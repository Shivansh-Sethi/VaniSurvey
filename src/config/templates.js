// Generated with qstack
import { ValidationError } from '../lib/errors.js';
import { CENSUS_SAMPLES, CENSUS_TEMPLATE } from './census.js';
/** Survey schemas. Each field type maps to an extractor in src/core/extractor.js. */

export const NUM_CUES = {
  members: 'log|logon|lok|sadasya|sadasy|members|member|people|persons|jan|vyakti|parivar mein|family mein|family of|maanse',
  age: 'saal|sal|varsh|years|year|umar|umr|age',
  months: 'mahine|mahina|month|months',
  anc: 'checkup|check up|anc|jaanch|janch',
  kids: 'bachche|bacche|baccha|bachcha|children|bache',
  rooms: 'kamre|kamra|kamron|rooms|room',
  land: 'bigha|acre|acres|ekad|ekar',
};

export const TEMPLATES = [
  {
    id: 'hh_welfare', name: 'Household & Welfare Survey', hi: 'घर एवं कल्याण सर्वे', prefix: 'HH-UP',
    fields: [
      { key: 'head_of_household_name', label: 'Head of household name', short: 'Name', hi: 'नाम', type: 'text' },
      { key: 'total_family_members', label: 'Total family members', short: 'Family members', hi: 'सदस्य', type: 'number', cues: NUM_CUES.members, min: 1, max: 30 },
      { key: 'primary_occupation', label: 'Primary occupation', short: 'Occupation', hi: 'काम', type: 'enum', options: {
        'Agriculture': ['kheti', 'kheti badi', 'kisan', 'kisaani', 'khet', 'sheti', 'farming', 'agriculture', 'farmer', 'farm'],
        'Daily Wage': ['mazdoori', 'majdoori', 'mazdoor', 'majdoor', 'dihadi', 'dihari', 'daily wage', 'labour', 'labourer', 'labor', 'nrega', 'manrega', 'mgnrega'],
        'Salaried': ['naukri', 'salary', 'tankhwah', 'tankha', 'job', 'private company', 'sarkari naukri', 'salaried'],
        'Self-Employed': ['dukaan', 'dukan', 'business', 'apna kaam', 'dhandha', 'shop', 'self employed', 'thela'],
        'Unemployed': ['berozgar', 'berojgar', 'koi kaam nahi', 'unemployed', 'no work', 'no job', 'kaam nahi milta', 'khaali'] } },
      { key: 'monthly_income_bracket', label: 'Monthly income bracket', short: 'Income', hi: 'आय', type: 'amount', buckets: [
        [10000, '< ₹10,000'], [25000, '₹10,000-₹25,000'], [Infinity, '> ₹25,000'] ], options: {
        '< ₹10,000': ['bahut kam kamai', 'das hazaar se kam'], '₹10,000-₹25,000': [], '> ₹25,000': ['pachhees hazaar se zyada', 'pachees hazaar se zyada'] } },
      // Follow-ups driven by the income answer (XLSForm `relevant` syntax, compared against option labels).
      { key: 'welfare_scheme', label: 'Government scheme received', short: 'Scheme', hi: 'सरकारी योजना', type: 'enum',
        relevant: "${monthly_income_bracket} = '< ₹10,000'", options: {
        'PM-KISAN': ['pm kisan', 'kisan samman', 'kisan nidhi'],
        'Pension': ['vridha pension', 'vidhwa pension', 'old age pension', 'pension milti'],
        'MGNREGA job card': ['job card', 'nrega card', 'manrega card'],
        'Ujjwala': ['ujjwala'],
        'None': ['koi yojana nahi', 'yojana ka labh nahi', 'koi labh nahi', 'no scheme'] } },
      { key: 'wants_scheme_help', label: 'Wants help applying for a scheme?', short: 'Scheme help', hi: 'योजना में मदद', type: 'enum',
        relevant: "${monthly_income_bracket} = '< ₹10,000' and ${welfare_scheme} = 'None'", options: {
        'Yes': ['madad chahiye', 'help chahiye', 'form bharwana', 'apply karna', 'yes help'],
        'No': ['madad nahi chahiye', 'no help needed', 'zarurat nahi'] } },
      { key: 'bank_account', label: 'Has a bank account?', short: 'Bank account', hi: 'बैंक खाता', type: 'enum',
        relevant: "${monthly_income_bracket} = '₹10,000-₹25,000' or ${monthly_income_bracket} = '> ₹25,000'", options: {
        'Yes': ['bank khata hai', 'bank account hai', 'jan dhan khata', 'account hai'],
        'No': ['bank khata nahi', 'bank account nahi', 'khata nahi'] } },
      { key: 'drinking_water_source', label: 'Drinking water source', short: 'Water source', hi: 'पानी', type: 'enum', options: {
        'Piped Tap': ['nal', 'tap', 'pipeline', 'tonti', 'nal jal', 'piped', 'supply'],
        'Handpump': ['handpump', 'hand pump', 'handpomp', 'haindpamp', 'haindpemp', 'hendpamp', 'chapakal', 'nalka', 'nalaka'],
        'Well': ['kuan', 'kuwan', 'kuwa', 'kua', 'well', 'kunwa'],
        'Tanker': ['tanker', 'tankar'] } },
      { key: 'has_pucca_house', label: 'Has pucca house?', short: 'House type', hi: 'पक्का घर', type: 'enum', options: {
        'Yes': ['pucca', 'pakka', 'cement', 'concrete', 'eent ka', 'pakka ghar'],
        'No': ['kaccha', 'kachcha', 'kacha', 'kutcha', 'mitti', 'mud', 'jhopdi', 'jhuggi', 'pakka nahi', 'pucca nahi', 'pakka nahin'] } },
      { key: 'ration_card_type', label: 'Ration card type', short: 'Ration card', hi: 'राशन कार्ड', type: 'enum', options: {
        'AAY / Antyodaya': ['antyodaya', 'antyoday', 'antoday', 'aay', 'peela card'],
        'Priority / BPL': ['bpl', 'beepeel', 'priority', 'gulabi card', 'laal card', 'garibi rekha'],
        'APL / None': ['apl', 'apeel', 'koi card nahi', 'ration card nahi', 'card nahi hai', 'no card'] } },
      { key: 'active_health_or_welfare_need', label: 'Active health/welfare need', short: 'Health need', hi: 'स्वास्थ्य समस्या', type: 'summary',
        keywords: ['pregnant', 'pregnent', 'garbhvati', 'pet se', 'tika', 'teeka', 'tikakaran', 'immunization', 'vaccine', 'bimar', 'beemar', 'bimari', 'dawai', 'ilaaj',
          'viklang', 'disabled', 'tb', 'sugar', 'bp', 'pension', 'kuposhit', 'malnutrition', 'operation', 'dialysis', 'widow', 'vidhwa'],
        none: ['koi zarurat nahi', 'koi zaroorat nahi', 'kuch nahi chahiye', 'sab theek hai', 'sab thik hai', 'no need', 'koi dikkat nahi'] },
    ],
  },
  {
    id: 'asha_mch', name: 'ASHA Maternal & Child Health Survey', hi: 'आशा मातृ एवं शिशु स्वास्थ्य सर्वे', prefix: 'MCH-UP',
    fields: [
      { key: 'mother_name', label: 'Mother name', short: 'Name', hi: 'नाम', type: 'text' },
      { key: 'age_of_mother', label: 'Age of mother (years)', short: 'Age', hi: 'उम्र', type: 'number', cues: NUM_CUES.age, min: 12, max: 55 },
      { key: 'pregnancy_status', label: 'Pregnancy status', short: 'Pregnancy status', hi: 'गर्भ स्थिति', type: 'enum', options: {
        'Pregnant': ['pregnant', 'garbhvati', 'pet se', 'umeed se', 'bachcha hone wala'],
        'Lactating': ['doodh pilati', 'stanpan', 'breastfeeding', 'lactating', 'chhota bachcha hai'],
        'Neither': ['pregnant nahi', 'nahi hai pregnant', 'neither'] } },
      { key: 'months_pregnant', label: 'Months pregnant', short: 'Months', hi: 'महीने', type: 'number', cues: NUM_CUES.months, min: 0, max: 10 },
      { key: 'anc_visits_done', label: 'ANC check-ups done', short: 'ANC visits', hi: 'जाँच', type: 'number', cues: NUM_CUES.anc, min: 0, max: 12 },
      { key: 'children_under_5', label: 'Children under 5', short: 'Children', hi: 'बच्चे', type: 'number', cues: NUM_CUES.kids, min: 0, max: 10 },
      { key: 'child_immunization_status', label: 'Child immunization status', short: 'Immunization', hi: 'टीकाकरण', type: 'enum', options: {
        'Complete': ['sab tika', 'sare tike', 'sab teeke', 'poora', 'pura', 'complete', 'lag gaye'],
        'Partial': ['baaki', 'baki', 'adhura', 'partial', 'kuch tike', 'thoda'],
        'Not Started': ['koi tika nahi', 'tika nahi laga', 'nahi lagwaya', 'not started'] } },
      { key: 'danger_signs', label: 'Danger signs / notes', short: 'Danger signs', hi: 'खतरे के लक्षण', type: 'summary',
        keywords: ['sujan', 'soojan', 'sar dard', 'sir dard', 'bleeding', 'khoon', 'bukhar', 'chakkar', 'dhundhla', 'pet dard', 'ulti', 'kamzori', 'anemia', 'khoon ki kami'],
        none: ['koi takleef nahi', 'takleef nahi', 'sab thik', 'koi dikkat nahi', 'no problem'] },
    ],
  },
  {
    id: 'socio_housing', name: 'Socioeconomic & Housing Survey', hi: 'सामाजिक-आर्थिक एवं आवास सर्वे', prefix: 'SEH-UP',
    fields: [
      { key: 'respondent_name', label: 'Respondent name', short: 'Name', hi: 'नाम', type: 'text' },
      { key: 'house_type', label: 'House type', short: 'House type', hi: 'घर का प्रकार', type: 'enum', options: {
        'Semi-Pucca': ['semi pucca', 'semi pakka', 'aadha pakka', 'adha pakka', 'tin ki chhat'],
        'Pucca': ['pucca', 'pakka', 'cement', 'concrete'],
        'Kutcha': ['kaccha', 'kachcha', 'kacha', 'kutcha', 'mitti', 'jhopdi'] } },
      { key: 'number_of_rooms', label: 'Number of rooms', short: 'Rooms', hi: 'कमरे', type: 'number', cues: NUM_CUES.rooms, min: 1, max: 20 },
      { key: 'toilet_access', label: 'Toilet access', short: 'Toilet', hi: 'शौचालय', type: 'enum', options: {
        'Own': ['apna toilet', 'toilet apna', 'ghar mein toilet', 'own toilet', 'apna shauchalay', 'sauchalay hai'],
        'Shared': ['shared', 'sajha', 'community toilet', 'sulabh', 'padosi'],
        'Open': ['khule mein', 'bahar jaate', 'open', 'toilet nahi'] } },
      { key: 'cooking_fuel', label: 'Cooking fuel', short: 'Cooking fuel', hi: 'ईंधन', type: 'enum', options: {
        'LPG': ['lpg', 'gas', 'cylinder', 'ujjwala'], 'Wood / Chulha': ['lakdi', 'chulha', 'wood', 'upla', 'kanda', 'gobar'],
        'Kerosene': ['kerosene', 'mitti ka tel', 'kerosin'], 'Biogas': ['biogas', 'gobar gas'] } },
      { key: 'has_electricity', label: 'Electricity connection?', short: 'Electricity', hi: 'बिजली', type: 'enum', options: {
        'Yes': ['bijli hai', 'light hai', 'bijli aati', 'electricity hai', 'meter hai', 'connection hai'],
        'No': ['bijli nahi', 'light nahi', 'no electricity', 'bijli nahin', 'connection nahi'] } },
      { key: 'land_owned', label: 'Land owned (bigha/acre)', short: 'Land', hi: 'जमीन', type: 'number', cues: NUM_CUES.land, min: 0, max: 500 },
      { key: 'vehicle_owned', label: 'Vehicle owned', short: 'Vehicle', hi: 'वाहन', type: 'enum', options: {
        'Four-Wheeler': ['car', 'gaadi', 'tractor', 'jeep', 'four wheeler'],
        'Two-Wheeler': ['motorcycle', 'bike', 'scooter', 'scooty', 'motor cycle', 'two wheeler'],
        'Bicycle': ['cycle', 'saikil', 'bicycle'],
        'None': ['koi gaadi nahi', 'koi vahan nahi', 'no vehicle', 'kuch nahi hai'] } },
    ],
  },
  CENSUS_TEMPLATE,
];

export const FIELD_TYPES = Object.freeze(['text', 'number', 'enum', 'amount', 'summary', 'date']);

/**
 * Returns the template with the given id, or the first template when the id is unknown.
 * @param {string} id
 */
export function getTemplate(id) {
  return TEMPLATES.find((t) => t.id === id) || custom.get(id) || TEMPLATES[0];
}

// Imported (XLSForm) templates. Archived ones stay resolvable so old records still render.
const custom = new Map();

export const isBuiltIn = (id) => TEMPLATES.some((t) => t.id === id);

/** Templates offered in the survey picker: built-in plus active imported forms. */
export function listTemplates({ includeArchived = false } = {}) {
  return [...TEMPLATES, ...[...custom.values()].filter((t) => includeArchived || !t.archived)];
}

export const listCustomTemplates = () => [...custom.values()];

export function registerTemplate(template) {
  if (isBuiltIn(template.id)) throw new ValidationError(`"${template.id}" is a built-in survey id`, { userMessage: 'That form id is already used by a built-in survey. Change form_id in the settings sheet.' });
  custom.set(template.id, template);
}

export function clearCustomTemplates() {
  custom.clear();
}

/** Lists option labels for enum/amount fields. */
export function optionLabels(field) {
  if (field.type === 'amount') return field.buckets.map((b) => b[1]);
  if (field.type === 'enum') return Object.keys(field.options);
  return [];
}

export const SAMPLES = {
  census: CENSUS_SAMPLES,
  hh_welfare: [
    ['Clean Hinglish + self-correction', 'Namaste ji. Unn mera naam Ramesh Kumar Yadav hai. Dekho ji, hum chaar log hain... nahi nahi, paanch log hain ghar mein. Main kheti karta hoon, matlab apna khet hai. Mahine ki kamai aath hazaar ke aaspaas hai. Peene ka paani handpump se aata hai. Ghar kaacha hai miiti ka. Card bpl hai. Bahu pregnant hai Usko tika lagwana hai.'],
    ['Noisy / unclear', 'Naam ji... (shor) ... naam Sunita Devi... umm... ... paani nal se ... card bpl ... bachche ro rahe ... dukaan hai chhoti si'],
  ],
  asha_mch: [
    ['ASHA visit', 'Mera naam Sunita Devi hai, umar 26 saal hai. Main pregnant hoon, saat mahine ho gaye. ANC checkup teen baar hua hai. Do bachche hain paanch saal se chhote. Bachche ka tika thoda baaki hai. Pairon mein thodi sujan aur sar dard rehta hai.'],
    ['Self-correction', 'Unn naam Kavita hai. Umar 22 saal... nahi nahi, 24 saal. Pregnant hai, chaar mahine. Checkup do baar.'],
  ],
  socio_housing: [
    ['Housing visit', 'Mera naam Mohammad Irfan hai. Ghar semi pucca hai, do kamre hain. Toilet apna hai. Khana LPG gas pe banta hai. Bijli hai. Do bigha zameen hai. Ek motorcycle hai.'],
  ],
};