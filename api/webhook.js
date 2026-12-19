// ============================================================
// HESNAZ AI - Telegram Bot Webhook Handler
// ============================================================

const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const ADMIN_ID = process.env.ADMIN_ID;
const PAYMENT_INFO = process.env.PAYMENT_INFO || "برای ادامه، اشتراک تهیه کنید.";

const FREE_MESSAGES_LIMIT = 3;
const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_TOKEN}`;

async function sendMessage(chatId, text, extra = {}) {
  await fetch(`${TELEGRAM_API}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", ...extra }),
  });
}

async function getUser(userId) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/users?telegram_id=eq.${userId}&select=*`,
    { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } }
  );
  const rows = await res.json();
  return rows[0] || null;
}

async function createUser(userId, firstName) {
  await fetch(`${SUPABASE_URL}/rest/v1/users`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      telegram_id: userId,
      first_name: firstName,
      message_count: 0,
      is_subscribed: false,
    }),
  });
}

async function incrementMessageCount(userId, current) {
  await fetch(`${SUPABASE_URL}/rest/v1/users?telegram_id=eq.${userId}`, {
    method: "PATCH",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message_count: current + 1 }),
  });
}

async function setSubscribed(userId, value) {
  await fetch(`${SUPABASE_URL}/rest/v1/users?telegram_id=eq.${userId}`, {
    method: "PATCH",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ is_subscribed: value }),
  });
}

async function askGemini(userText) {
  const systemPrompt =
    "تو یک دستیار حرفه‌ای تولید محتوا برای شبکه‌های اجتماعی هستی. " +
    "به کاربر کمک کن کپشن، ایده‌ی پست، متن تبلیغاتی یا محتوای خلاقانه بنویسه. " +
    "جواب‌ها کوتاه، کاربردی و به زبان خود کاربر باشن.";

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: userText }] }],
        systemInstruction: { parts: [{ text: systemPrompt }] },
      }),
    }
  );
  const data = await res.json();
  return (
    data?.candidates?.[0]?.content?.parts?.[0]?.text ||
    "ببخشید، الان نتونستم جواب بدم. دوباره امتحان کن."
  );
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(200).send("ok");

  const update = req.body;
  const message = update?.message;
  if (!message || !message.text) return res.status(200).send("ok");

  const chatId = message.chat.id;
  const userId = String(message.from.id);
  const firstName = message.from.first_name || "";
  const text = message.text.trim();

  if (text === "/start") {
    let user = await getUser(userId);
    if (!user) await createUser(userId, firstName);
    await sendMessage(
      chatId,
      `سلام ${firstName}! 👋\nمن دستیار تولید محتوای HESNAZ AI هستم.\nبرام بنویس چی می‌خوای تا کمکت کنم.\n\n${FREE_MESSAGES_LIMIT} پیام اول رایگانه 🎁`
    );
    return res.status(200).send("ok");
  }

  if (text.startsWith("/approve") && userId === ADMIN_ID) {
    const targetId = text.split(" ")[1];
    if (targetId) {
      await setSubscribed(targetId, true);
      await sendMessage(chatId, `✅ کاربر ${targetId} مشترک شد.`);
      await sendMessage(targetId, "🎉 اشتراکت فعال شد! حالا می‌تونی بدون محدودیت استفاده کنی.");
    }
    return res.status(200).send("ok");
  }

  let user = await getUser(userId);
  if (!user) {
    await createUser(userId, firstName);
    user = { message_count: 0, is_subscribed: false };
  }

  if (!user.is_subscribed && user.message_count >= FREE_MESSAGES_LIMIT) {
    await sendMessage(
      chatId,
      `پیام‌های رایگانت تموم شد 🙏\n\nبرای ادامه، اشتراک تهیه کن:\n${PAYMENT_INFO}\n\nبعد از پرداخت، رسید رو برای ادمین بفرست.`
    );
    return res.status(200).send("ok");
  }

  const reply = await askGemini(text);
  await sendMessage(chatId, reply);

  if (!user.is_subscribed) {
    await incrementMessageCount(userId, user.message_count);
  }

  return res.status(200).send("ok");
}
