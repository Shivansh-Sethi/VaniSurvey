/**
 * What the enumerator asks the respondent, per field. Read aloud by the speaker button.
 * Hindi is used for hi-IN, en-IN and tks (not widely understood in the field); English for en-IN.
 */

export const PROMPTS = Object.freeze({
  // Household & Welfare
  head_of_household_name: { hi: "घर के मुखिया का पूरा नाम क्या है?", en: "What is the full name of the head of the household?" },
  total_family_members: { hi: "कुल कितने लोग इस घर में रहते हैं?", en: "How many people live in your household in total?" },
  primary_occupation: { hi: "घर में मुख्य कमाई का जरिया क्या है - खेती, दिहाड़ी, नौकरी या अपना काम?", en: "What is the main source of income - farming, daily wage, a salaried job or own business?" },
  monthly_income_bracket: { hi: "पूरे परिवार की महीने की लगभग कितनी कमाई है?", en: "Roughly how much does the whole family earn in a month?" },
  drinking_water_source: { hi: "पीने का पानी कहाँ से आता है - नल, हैंडपंप, कुआँ या टैंकर?", en: "Where does your drinking water come from - tap, handpump, well or tanker?" },
  has_pucca_house: { hi: "क्या आपका घर पक्का है, ईंट और सीमेंट का बना?", en: "Is your house pucca - made of brick and cement?" },
  ration_card_type: { hi: "आपके पास किस तरह का राशन कार्ड है - अंत्योदय, BPL या APL?", en: "Which ration card do you have - Antyodaya, BPL or APL?" },
  welfare_schemes: { hi: "क्या परिवार को कोई सरकारी योजना मिलती है, जैसे PM-KISAN, पेंशन, मनरेगा जॉब कार्ड या उज्ज्वला?", en: "Does the family get any government scheme, such as PM-KISAN, a pension, as MGNREGA job card or Ujjwala?" },
  wants_scheme_help: { hi: "क्या आप किसी योजना के लिए आवेदन करने में मदद चाहते हैं?", en: "Would you like help applying for a scheme?" },
  bank_account: { hi: "क्या परिवार में किसी का बैंक खाता है?", en: "Does anyone in the family have a bank account?" },
  active_health_or_welfare_needs: { hi: "क्या घर में किसी को अभी इलाज, टीकाकरण, पेंशन या किसी कल्याण योजना की जरूरत है?", en: "Does anyone at home need treatment, vaccination, a pension or a welfare scheme right now?" },
  // ASHA Maternal & Child Health
  mother_name: { hi: "माँ का नाम क्या है?", en: "What is the mother's name?" },
  age_of_mother: { hi: "आपकी उम्र कितने साल है?", en: "How old are you, in years?" },
  pregnancy_status: { hi: "क्या आप अभी गर्भवती हैं, या छोटे बच्चे को दूध पिला रही हैं?", en: "Are you pregnant now, or breastfeeding a baby?" },
  months_pregnant: { hi: "आपको कितने महीने का गर्भ है?", en: "How many months pregnant are you?" },
  anc_visits_done: { hi: "अब तक प्रसवपूर्व जाँच कितनी बार हुई है?", en: "How many antenatal check-ups have you had so far?" },
  children_under_five: { hi: "घर में पाँच साल से कम उम्र के कितने बच्चे हैं?", en: "How many children under five live in the household?" },
  child_immunization_status: { hi: "क्या बच्चे के सभी टीके लग गए हैं, कुछ लगे हैं, या अभी नहीं लगे?", en: "Has the child had all vaccines, only some, or none yet?" },
  danger_signs: { hi: "क्या कोई सूजन, तेज सिरदर्द, खून बहना, बुखार या धुँधला दिखना है?", en: "Any swelling, severe headache, bleeding, fever or blurred vision?" },
  // Socioeconomic & Housing
  respondent_name: { hi: "आपका नाम क्या है?", en: "What is your name?" },
  house_type: { hi: "घर कैसा है - कच्चा, पक्का या अर्ध-पक्का?", en: "Is the house kutcha, pucca or semi-pucca?" },
  number_of_rooms: { hi: "घर में कितने कमरे हैं?", en: "How many rooms does the house have?" },
  toilet_access: { hi: "क्या आपके पास अपना शौचालय है, साझा है, या बाहर जाते हैं?", en: "Do you have your own toilet, a shared one, or go in the open?" },
  cooking_fuel: { hi: "खाना किस पर बनता है - LPG, लकड़ी या चूल्हा, मिट्टी का तेल या बायोगैस?", en: "What do you cook with - LPG, wood or chulha, kerosene or biogas?" },
  has_electricity: { hi: "क्या घर में बिजली का कनेक्शन है?", en: "Does the house have an electricity connection?" },
  land_owned: { hi: "आपके पास कितनी जमीन है, बीघा या एकड़ में?", en: "How much land do you own, in bigha or acres?" },
  vehicle_owned: { hi: "परिवार के पास कौन सी गाड़ी है - साइकिल, मोटरसाइकिल, कार या ट्रैक्टर, या कुछ नहीं?", en: "What vehicle does the household own - bicycle, motorcycle, car or tractor, or none?" },
});

/**
 * Picks the question text and speech language for a field.
 * @param {{ key: string, label: string }} field
 * @param {string} uiLang one of the app's language codes
 * @returns {{ text: string, lang: 'hi-IN' | 'en-IN' }}
 */
export function promptFor(field, uiLang) {
  const p = field.ask || (field.key && PROMPTS[field.key]);
  if (!p) return { text: field.label, lang: "en-IN" };
  return uiLang === "en-IN" ? { text: p.en, lang: "en-IN" } : { text: p.hi, lang: "hi-IN" };
}