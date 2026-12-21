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

async function checkedJson(response, service) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.ok === false) {
    const detail = data?.description || data?.message || response.statusText || "Unknown error";
    throw new Error(`${service} request failed (${response.status}): ${detail}`);
  }
  return data;
}

async function sendMessage(chatId, text, extra = {}) {
  if (!TELEGRAM_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is missing");
  const response = await fetch(`${TELEGRAM_API}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", ...extra }),
  });
  await checkedJson(response, "Telegram sendMessage");
}

async function getUser(userId) {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error("Supabase environment variables are missing");
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/users?telegram_id=eq.${userId}&select=*`,
    { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } }
  );
  const rows = await checkedJson(res, "Supabase getUser");
  return rows[0] || null;
}

async function createUser(userId, firstName) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/users`, {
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
  if (!res.ok) throw new Error(`Supabase createUser failed (${res.status}): ${await res.text()}`);
}

async function incrementMessageCount(userId, current) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/users?telegram_id=eq.${userId}`, {
    method: "PATCH",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message_count: current + 1 }),
  });
  if (!res.ok) throw new Error(`Supabase incrementMessageCount failed (${res.status}): ${await res.text()}`);
}

async function setSubscribed(userId, value) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/users?telegram_id=eq.${userId}`, {
    method: "PATCH",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ is_subscribed: value }),
  });
  if (!res.ok) throw new Error(`Supabase setSubscribed failed (${res.status}): ${await res.text()}`);
}

async function askGemini(userText) {
  if (!GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is missing");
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
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data?.error?.message || res.statusText || "Unknown error";
    throw new Error(`Gemini request failed (${res.status}): ${detail}`);
  }
  const answer = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!answer) throw new Error(data?.promptFeedback?.blockReason || "Gemini returned no answer");
  return answer;
}

export default async function handler(req, res) {
  try {
    if (req.method !== "POST") return res.status(200).send("ok");

    const update = req.body;
    const message = update?.message;
    if (!message || !message.text) {
      console.log("Webhook received a non-text or unsupported Telegram update");
      return res.status(200).send("ok");
    }

    const chatId = message.chat.id;
    const userId = String(message.from.id);
    const firstName = message.from.first_name || "";
    const text = message.text.trim();

    if (text === "/start") {
      let user = await getUser(userId);
      if (!user) await createUser(userId, firstName);
      await sendMessage(
        chatId,
        `سلام ${firstName}! 👋\\nمن دستیار تولید محتوای HESNAZ AI هستم.\\nبرام بنویس چی می‌خوای تا کمکت کنم.\\n\\n${FREE_MESSAGES_LIMIT} پیام اول رایگانه 🎁`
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
        `پیام‌های رایگانت تموم شد 🙏\\n\\nبرای ادامه، اشتراک تهیه کن:\\n${PAYMENT_INFO}\\n\\nبعد از پرداخت، رسید رو برای ادمین بفرست.`
      );
      return res.status(200).send("ok");
    }

    const reply = await askGemini(text);
    await sendMessage(chatId, reply);

    if (!user.is_subscribed) {
      await incrementMessageCount(userId, user.message_count);
    }

    return res.status(200).send("ok");
  } catch (error) {
    console.error("HESNAZ webhook error:", error?.message || "Unknown error");
    return res.status(200).send("ok");
  }
}
