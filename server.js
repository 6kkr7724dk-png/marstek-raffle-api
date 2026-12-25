const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const TelegramBot = require('node-telegram-bot-api');

const app = express();
app.use(cors());
app.use(express.json());

// Переменные окружения на Railway
const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID;
const PORT = process.env.PORT || 3000;

if (!BOT_TOKEN || !ADMIN_CHAT_ID) {
  console.error('Ошибка: добавь BOT_TOKEN и ADMIN_CHAT_ID в Variables на Railway!');
  process.exit(1);
}

const bot = new TelegramBot(BOT_TOKEN, { polling: true });

// Файл-база данных (на Railway можно подключить Volume или заменить на Postgres)
const DB_FILE = path.join(__dirname, 'orders.json');

function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    const initial = { nextTicket: 126, orders: [] };
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

// Эндпоинт для создания заявки с сайта
app.post('/api/order', async (req, res) => {
  try {
    const { name, phone, email, count, amount } = req.body;

    if (!name || !phone || !email || !count) {
      return res.status(400).json({ error: 'Заповніть усі поля' });
    }

    const db = loadDB();
    const qty = Number(count);
    const tickets = [];

    for (let i = 0; i < qty; i++) {
      tickets.push(db.nextTicket++);
    }

    const orderId = Date.now().toString().slice(-6);
    const order = {
      id: orderId,
      name,
      phone,
      email,
      count: qty,
      amount: Number(amount) || qty * 100,
      tickets,
      status: 'pending',
      createdAt: new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' })
    };

    db.orders.push(order);
    saveDB(db);

    const text =
      `🎄 *Нова заявка #${order.id}*\n\n` +
      `👤 *Ім'я:* ${order.name}\n` +
      `📞 *Телефон:* ${order.phone}\n` +
      `📧 *Email:* ${order.email}\n` +
      `🎟 *Білети (${order.count} шт.):* ${tickets.map(t => `№${t}`).join(', ')}\n` +
      `💰 *Сума:* ${order.amount} ₴\n` +
      `🕒 *Час:* ${order.createdAt}\n\n` +
      `Статус: ⏳ Очікує перевірки`;

    await bot.sendMessage(ADMIN_CHAT_ID, text, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [[
          { text: '✅ Підтвердити', callback_data: `approve_${order.id}` },
          { text: '❌ Відхилити', callback_data: `reject_${order.id}` }
        ]]
      }
    });

    res.json({ ok: true, orderId, tickets });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка сервера' });
  }
});

// Обработка нажатий кнопок в Telegram
bot.on('callback_query', async (query) => {
  const data = query.data;
  const chatId = query.message.chat.id;
  const messageId = query.message.message_id;

  if (String(chatId) !== String(ADMIN_CHAT_ID)) {
    return bot.answerCallbackQuery(query.id, { text: 'Немає доступу' });
  }

  const [action, orderId] = data.split('_');
  const db = loadDB();
  const order = db.orders.find(o => o.id === orderId);

  if (!order) {
    return bot.answerCallbackQuery(query.id, { text: 'Заявку не знайдено' });
  }

  if (action === 'approve') {
    order.status = 'paid';
    saveDB(db);
    await bot.editMessageText(
      query.message.text.replace('⏳ Очікує перевірки', '✅ ПІДТВЕРДЖЕНО'),
      { chat_id: chatId, message_id: messageId }
    );
    await bot.answerCallbackQuery(query.id, { text: `Заявка #${orderId} підтверджена!` });
  } else if (action === 'reject') {
    order.status = 'rejected';
    saveDB(db);
    await bot.editMessageText(
      query.message.text.replace('⏳ Очікує перевірки', '❌ ВІДХИЛЕНО'),
      { chat_id: chatId, message_id: messageId }
    );
    await bot.answerCallbackQuery(query.id, { text: `Заявка #${orderId} відхилена` });
  }
});

// Команда для выгрузки всех оплаченных билетов под Random.org
bot.onText(/\/list/, (msg) => {
  if (String(msg.chat.id) !== String(ADMIN_CHAT_ID)) return;
  const db = loadDB();
  const paid = db.orders.filter(o => o.status === 'paid');
  if (!paid.length) {
    return bot.sendMessage(msg.chat.id, 'Оплачених заявок поки немає.');
  }
  const lines = paid.map(o =>
    `${o.tickets.map(t => `№${t}`).join(', ')} — ${o.name} (${o.phone}, ${o.email})`
  );
  bot.sendMessage(msg.chat.id, `📋 *Підтверджені білети:*\n\n${lines.join('\n')}`, { parse_mode: 'Markdown' });
});

app.get('/', (req, res) => res.send('MARSTEK Raffle API працює'));

app.listen(PORT, () => console.log(`Server started on port ${PORT}`));