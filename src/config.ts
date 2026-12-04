// Central config: languages, voices, audiences, official help (hard-coded, never LLM-written), brand.

export const BRAND = "EnfoldAI";
export const MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
// First model is tried first; later ones are fallbacks if a model is unavailable or rate-limited on the free tier.
export const GEMINI_MODELS = (process.env.GEMINI_MODEL || "gemini-3.5-flash,gemini-3.5-flash-lite").split(",").map((s) => s.trim());

export type LangCode = "en" | "hi" | "ta" | "bn" | "te" | "mr";

export interface LangPack {
  code: LangCode;
  name: string; // English name
  native: string; // native name
  voice: string; // Microsoft Edge neural voice
  labels: {
    alert: string;
    signs: string;
    help: string;
    share: string;
    looksLike: string;
    swipe: string;
    callNow: string;
    report: string;
    chakshu: string;
  };
  // Spoken + captioned end card. Hard-coded so advice is always official.
  endSay: string;
}

export const LANGS: Record<LangCode, LangPack> = {
  en: {
    code: "en",
    name: "English",
    native: "English",
    voice: "en-IN-NeerjaNeural",
    labels: {
      alert: "SCAM ALERT",
      signs: "Warning signs",
      help: "Official help",
      share: "Forward to protect your family",
      looksLike: "It looks like this",
      swipe: "Swipe",
      callNow: "Cheated? Call",
      report: "Report online",
      chakshu: "Report fraud calls/SMS on Chakshu",
    },
    endSay: "If you are cheated, call 1930 right away. Share this warning with your family.",
  },
  hi: {
    code: "hi",
    name: "Hindi",
    native: "हिन्दी",
    voice: "hi-IN-SwaraNeural",
    labels: {
      alert: "धोखाधड़ी अलर्ट",
      signs: "खतरे के संकेत",
      help: "आधिकारिक मदद",
      share: "परिवार को बचाने के लिए आगे भेजें",
      looksLike: "ऐसा दिखता है",
      swipe: "आगे देखें",
      callNow: "ठगी हुई? कॉल करें",
      report: "ऑनलाइन शिकायत",
      chakshu: "फ़र्ज़ी कॉल/SMS की शिकायत चक्षु पर",
    },
    endSay: "ठगी हो जाए तो तुरंत 1930 पर कॉल करें। यह चेतावनी अपने परिवार के साथ शेयर करें।",
  },
  ta: {
    code: "ta",
    name: "Tamil",
    native: "தமிழ்",
    voice: "ta-IN-PallaviNeural",
    labels: {
      alert: "மோசடி எச்சரிக்கை",
      signs: "எச்சரிக்கை அறிகுறிகள்",
      help: "அதிகாரப்பூர்வ உதவி",
      share: "குடும்பத்தைக் காக்க பகிருங்கள்",
      looksLike: "இது இப்படித் தோன்றும்",
      swipe: "ஸ்வைப்",
      callNow: "ஏமாற்றப்பட்டீர்களா? அழைக்கவும்",
      report: "ஆன்லைனில் புகார்",
      chakshu: "மோசடி அழைப்பு/SMS: சக்ஷுவில் புகார்",
    },
    endSay: "மோசடி நடந்தால் உடனே 1930 ஐ அழையுங்கள். இந்த எச்சரிக்கையை உங்கள் குடும்பத்துடன் பகிருங்கள்.",
  },
  bn: {
    code: "bn",
    name: "Bengali",
    native: "বাংলা",
    voice: "bn-IN-TanishaaNeural",
    labels: {
      alert: "প্রতারণা সতর্কতা",
      signs: "বিপদের লক্ষণ",
      help: "সরকারি সাহায্য",
      share: "পরিবারকে বাঁচাতে শেয়ার করুন",
      looksLike: "দেখতে এমন হয়",
      swipe: "সোয়াইপ",
      callNow: "প্রতারিত? ফোন করুন",
      report: "অনলাইনে অভিযোগ",
      chakshu: "ভুয়ো কল/SMS: চক্ষু-তে জানান",
    },
    endSay: "প্রতারিত হলে সঙ্গে সঙ্গে 1930-এ ফোন করুন। এই সতর্কবার্তা পরিবারের সাথে শেয়ার করুন।",
  },
  te: {
    code: "te",
    name: "Telugu",
    native: "తెలుగు",
    voice: "te-IN-ShrutiNeural",
    labels: {
      alert: "మోసం హెచ్చరిక",
      signs: "హెచ్చరిక సంకేతాలు",
      help: "అధికారిక సహాయం",
      share: "కుటుంబాన్ని కాపాడటానికి షేర్ చేయండి",
      looksLike: "ఇది ఇలా కనిపిస్తుంది",
      swipe: "స్వైప్",
      callNow: "మోసపోయారా? కాల్ చేయండి",
      report: "ఆన్‌లైన్ ఫిర్యాదు",
      chakshu: "మోసపు కాల్/SMS: చక్షులో ఫిర్యాదు",
    },
    endSay: "మోసపోతే వెంటనే 1930 కి కాల్ చేయండి. ఈ హెచ్చరికను మీ కుటుంబంతో పంచుకోండి.",
  },
  mr: {
    code: "mr",
    name: "Marathi",
    native: "मराठी",
    voice: "mr-IN-AarohiNeural",
    labels: {
      alert: "फसवणूक इशारा",
      signs: "धोक्याची चिन्हे",
      help: "अधिकृत मदत",
      share: "कुटुंबाला वाचवण्यासाठी पुढे पाठवा",
      looksLike: "हे असे दिसते",
      swipe: "पुढे पाहा",
      callNow: "फसवणूक झाली? कॉल करा",
      report: "ऑनलाइन तक्रार",
      chakshu: "बनावट कॉल/SMS: चक्षूवर तक्रार",
    },
    endSay: "फसवणूक झाल्यास लगेच 1930 वर कॉल करा. ही सूचना तुमच्या कुटुंबासोबत शेअर करा.",
  },
};

// Only these official channels may appear as advice.
export const OFFICIAL = {
  helpline: "1930",
  portal: "cybercrime.gov.in",
  chakshu: "sancharsaathi.gov.in",
};
export const OFFICIAL_DOMAINS = ["cybercrime.gov.in", "sancharsaathi.gov.in"];
export const OFFICIAL_REPORTING = {
  helpline: OFFICIAL.helpline,
  portal: "https://" + OFFICIAL.portal + "/",
  chakshu: "https://" + OFFICIAL.chakshu + "/sfc/",
};

export type Audience = "general" | "elderly" | "youth" | "shopkeepers";
export const AUDIENCES: Record<Audience, string> = {
  general: "the general public across India; simple everyday words",
  elderly: "senior citizens and parents (60+) who are new to smartphones; very simple, respectful, reassuring, no jargon",
  youth: "students and young job-seekers who use Instagram and WhatsApp; punchy and direct",
  shopkeepers: "small shopkeepers and street vendors who accept UPI/QR payments; practical, shop-counter language",
};

// Icon keys the LLM may pick; mapped to Lucide icon file names.
export const ICONS = {
  phone: "phone-call",
  message: "message-square-warning",
  link: "link-2-off",
  qr: "qr-code",
  lock: "lock",
  otp: "key-round",
  rupee: "indian-rupee",
  bank: "landmark",
  police: "siren",
  clock: "timer",
  gift: "gift",
  briefcase: "briefcase",
  user: "user-x",
  alert: "triangle-alert",
  ban: "ban",
  video: "video",
  shield: "shield-check",
  card: "credit-card",
  document: "file-warning",
  package: "package",
  app: "smartphone",
  eye: "eye",
  hand: "hand",
} as const;
export type IconKey = keyof typeof ICONS;
export const ICON_KEYS = Object.keys(ICONS) as IconKey[];
