/**
 * Census survey, mirroring backend/data/census_form.json (same question ids, which the backend's
 * age / date-of-birth consistency check relies on). Option keys are the stored answers. Synonyms are sent
 * to Sarvam as aliases and also drive the offline extractor, which scans the whole transcript for each
 * question, so Latin-script synonyms are kept specific ('other', 'open', 'm' would match anywhere).
 * `required` matches the JSON and blocks submission while unanswered. `ask` is the read-aloud question; `nameLike: false` stops the offline extractor treating text as a name.
 */
const yesNo = (yes, no) => ({ Yes: yes, No: no });
const freeText = (extra) => ({ type: 'summary', keywords: [], none: [], ...extra });

export const CENSUS_TEMPLATE = {
  id: 'census', name: 'Census Enumeration Form', hi: 'जनगणना प्रपत्र', prefix: 'CEN-UP',
  noGuessing: true, // never fuzzy-guess unanswered census questions
  fields: [
    // The first field is shown as the respondent in record lists.
    { key: 'name', required: true, label: 'Name', short: 'Name', hi: 'नाम', type: 'text',
      ask: { hi: 'आपका पूरा नाम क्या है?', en: 'What is your full name?' } },
    { key: 'house_number', required: true, label: 'House number', short: 'House number', hi: 'मकान नंबर', type: 'text', nameLike: false,
      ask: { hi: 'आपका मकान नंबर क्या है?', en: 'What is your house number?' } },
    { key: 'household_size', required: true, label: 'Number of members in household', short: 'Members', hi: 'सदस्य', type: 'number', min: 1, max: 50,
      cues: 'log|logon|sadasya|members|member|people|persons|jan|vyakti',
      ask: { hi: 'घर में कुल कितने लोग रहते हैं?', en: 'How many members are in your household?' } },
    { key: 'drinking_water_source', required: true, label: 'Main source of drinking water', short: 'Water source', hi: 'पानी का स्रोत', type: 'enum',
      ask: { hi: 'पीने का पानी मुख्य रूप से कहाँ से आता है?', en: 'What is your main source of drinking water?' },
      options: {
        'Tap water from treated source': ['treated tap', 'municipal tap', 'sarkari nal', 'नल का पानी', 'सरकारी नल'],
        'Tap water from untreated source': ['untreated tap', 'बिना शुद्ध नल का पानी'],
        Handpump: ['handpump', 'hand pump', 'chapakal', 'हैंडपंप', 'हैण्डपम्प'],
        Well: ['kuan', 'kuwan', 'kunwa', 'कुआं', 'कुआँ'],
        'Tubewell or borehole': ['tubewell', 'tube well', 'borehole', 'borewell', 'ट्यूबवेल', 'बोरवेल'],
        Other: ['अन्य', 'कुछ और'] } },
    { key: 'electricity', label: 'Is electricity the main source of lighting', short: 'Electricity', hi: 'बिजली', type: 'enum',
      ask: { hi: 'क्या घर में रोशनी का मुख्य साधन बिजली है?', en: 'Is electricity your main source of lighting?' },
      options: yesNo(['bijli hai', 'electricity hai'], ['bijli nahi', 'bijli nahin', 'no electricity']) },
    { key: 'toilet_access', label: 'Toilet facility', short: 'Toilet', hi: 'शौचालय', type: 'enum',
      ask: { hi: 'शौचालय कैसा है - अपना, सार्वजनिक, या खुले में जाते हैं?', en: 'Do you have your own latrine, use a public one, or go in the open?' },
      options: {
        'Own latrine within premises': ['own toilet', 'private toilet', 'apna toilet', 'apna shauchalay', 'अपना शौचालय', 'निजी शौचालय'],
        'Public latrine': ['community toilet', 'public toilet', 'सार्वजनिक शौचालय', 'सामुदायिक शौचालय'],
        'Open defecation': ['no toilet', 'khule mein', 'toilet nahi', 'खुले में शौच', 'शौचालय नहीं है'] } },
    { key: 'mobile_phone', label: 'Household has mobile phone', short: 'Mobile phone', hi: 'मोबाइल', type: 'enum',
      ask: { hi: 'क्या घर में मोबाइल फोन है?', en: 'Does the household have a mobile phone?' },
      options: yesNo(['mobile hai', 'phone hai'], ['mobile nahi', 'phone nahi', 'no mobile', 'no phone']) },
    { key: 'relationship_to_head', required: true, label: 'Relationship to head of household', short: 'Relation', hi: 'मुखिया से संबंध', type: 'enum',
      ask: { hi: 'घर के मुखिया से आपका क्या रिश्ता है?', en: 'What is your relationship to the head of the household?' },
      options: {
        Head: ['main mukhiya', 'head of household hoon', 'मुखिया', 'खुद'],
        Spouse: ['patni hoon', 'pati hoon', 'पति', 'पत्नी', 'जीवनसाथी'],
        Son: ['beta hoon', 'beta hun', 'बेटा', 'पुत्र'],
        Daughter: ['beti hoon', 'beti hun', 'बेटी', 'पुत्री'],
        Parent: ['पिता', 'माता', 'मां', 'बाप'],
        'Other relative': ['rishtedar hoon', 'भाई', 'बहन', 'रिश्तेदार'],
        'Not related': ['non relative', 'kirayedar', 'रिश्तेदार नहीं', 'किरायेदार', 'नौकर'] } },
    { key: 'sex', required: true, label: 'Sex', short: 'Sex', hi: 'लिंग', type: 'enum',
      ask: { hi: 'लिंग - पुरुष, महिला या तीसरा लिंग?', en: 'Sex: male, female or third gender?' },
      options: {
        Male: ['male', 'purush', 'पुरुष', 'आदमी', 'लड़का'],
        Female: ['female', 'mahila', 'aurat', 'महिला', 'औरत', 'लड़की'],
        'Third gender': ['third gender', 'transgender', 'kinnar', 'किन्नर', 'तीसरा लिंग'] } },
    { key: 'date_of_birth', label: 'Date of birth', short: 'Birth date', hi: 'जन्म तिथि', type: 'date',
      ask: { hi: 'आपकी जन्म तिथि क्या है?', en: 'What is your date of birth?' } },
    { key: 'age', required: true, label: 'Age in completed years', short: 'Age', hi: 'उम्र', type: 'number', min: 0, max: 120,
      cues: 'saal|sal|varsh|years|year|umar|umr|age',
      ask: { hi: 'आपकी पूरी हुई उम्र कितने साल है?', en: 'What is your age in completed years?' } },
    { key: 'marital_status', required: true, label: 'Marital status', short: 'Marital status', hi: 'वैवाहिक स्थिति', type: 'enum',
      ask: { hi: 'आपकी वैवाहिक स्थिति क्या है?', en: 'What is your marital status?' },
      options: {
        'Never married': ['never married', 'unmarried', 'avivahit', 'kunwara', 'kunwari', 'अविवाहित', 'कुंवारा', 'कुंवारी'],
        Married: ['married', 'vivahit', 'shadishuda', 'विवाहित', 'शादीशुदा'],
        Widowed: ['widow', 'widowed', 'widower', 'vidhwa', 'vidhur', 'विधवा', 'विधुर'],
        Divorced: ['divorced', 'talaakshuda', 'तलाकशुदा', 'तलाक'],
        Separated: ['separated', 'अलग रहते हैं', 'अलगाव'] } },
    { key: 'religion', required: true, label: 'Religion', short: 'Religion', hi: 'धर्म', type: 'enum',
      ask: { hi: 'आपका धर्म क्या है?', en: 'What is your religion?' },
      options: {
        Hindu: ['hindu', 'हिंदू', 'हिन्दू'],
        Muslim: ['muslim', 'islam', 'मुस्लिम', 'इस्लाम'],
        Christian: ['christian', 'isai', 'ईसाई', 'क्रिश्चियन'],
        Sikh: ['sikh', 'सिख'],
        Buddhist: ['buddhist', 'bauddh', 'बौद्ध'],
        Jain: ['jain', 'जैन'],
        'Other religion': ['other religion', 'अन्य धर्म'],
        'No religion': ['no religion', 'atheist', 'nastik', 'कोई धर्म नहीं', 'नास्तिक'] } },
    { key: 'social_category', required: true, label: 'Social category', short: 'Category', hi: 'सामाजिक श्रेणी', type: 'enum',
      ask: { hi: 'आपकी सामाजिक श्रेणी क्या है - अनुसूचित जाति, अनुसूचित जनजाति या अन्य?', en: 'Social category: Scheduled Caste, Scheduled Tribe or other?' },
      options: {
        'Scheduled Caste': ['scheduled caste', 'anusuchit jati', 'अनुसूचित जाति', 'एससी'],
        'Scheduled Tribe': ['scheduled tribe', 'anusuchit janjati', 'अनुसूचित जनजाति', 'एसटी'],
        Other: ['general category', 'obc', 'सामान्य', 'अन्य पिछड़ा वर्ग'] } },
    { key: 'mother_tongue', label: 'Mother tongue', short: 'Mother tongue', hi: 'मातृभाषा', ...freeText(),
      ask: { hi: 'आपकी मातृभाषा क्या है?', en: 'What is your mother tongue?' } },
    { key: 'literate', required: true, label: 'Can read and write', short: 'Literacy', hi: 'साक्षर', type: 'enum',
      ask: { hi: 'क्या आप पढ़ना-लिखना जानते हैं?', en: 'Can you read and write?' },
      options: yesNo(['padhna likhna aata', 'padh likh sakta', 'padh likh sakti', 'can read and write'],
        ['padhna likhna nahi', 'padh likh nahi', 'anpadh', 'cannot read']) },
    { key: 'highest_education', label: 'Highest education level', short: 'Education', hi: 'शिक्षा', type: 'enum',
      ask: { hi: 'आपने कहाँ तक पढ़ाई की है?', en: 'What is your highest level of education?' },
      options: {
        'Below primary': ['below primary', 'no schooling', 'प्राथमिक से कम', 'अशिक्षित'],
        Primary: ['primary', 'प्राथमिक'],
        Middle: ['middle school', 'middle pass', 'मध्यम', 'मिडल'],
        Secondary: ['secondary', 'matric', '10th', 'dasvi', 'दसवीं', 'माध्यमिक'],
        'Higher secondary': ['higher secondary', '12th', 'intermediate', 'barahvi', 'बारहवीं', 'उच्च माध्यमिक'],
        Graduate: ['graduate', 'bachelors', 'स्नातक', 'ग्रेजुएट'],
        Postgraduate: ['postgraduate', 'post graduate', 'masters', 'स्नातकोत्तर'] } },
    { key: 'work_status', required: true, label: 'Work status', short: 'Work status', hi: 'रोजगार', type: 'enum',
      ask: { hi: 'काम की स्थिति क्या है - पूरे साल काम, कभी-कभी काम, या काम नहीं करते?', en: 'Do you work most of the year, only part of it, or not at all?' },
      options: {
        'Main worker': ['main worker', 'full time', 'मुख्य कामगार', 'पूरे समय काम'],
        'Marginal worker': ['marginal worker', 'part time', 'seasonal', 'kabhi kabhi kaam', 'सीमांत कामगार', 'कभी कभी काम'],
        'Non-worker': ['non worker', 'not working', 'unemployed', 'berojgar', 'homemaker', 'grihini', 'काम नहीं करता', 'बेरोजगार', 'गृहिणी'] } },
    { key: 'occupation', label: 'Occupation', short: 'Occupation', hi: 'पेशा', ...freeText(),
      ask: { hi: 'आप क्या काम करते हैं?', en: 'What is your occupation?' } },
    { key: 'disability', label: 'Disability', short: 'Disability', hi: 'विकलांगता', type: 'enum',
      ask: { hi: 'क्या आपको कोई विकलांगता है?', en: 'Do you have any disability?' },
      options: {
        None: ['no disability', 'koi viklangta nahi', 'कोई विकलांगता नहीं'],
        'In seeing': ['blind', 'visual disability', 'दृष्टि', 'अंधा'],
        'In hearing': ['deaf', 'hearing disability', 'सुनने में', 'बहरा'],
        'In speech': ['speech disability', 'बोलने में', 'गूंगा'],
        'In movement': ['locomotor', 'chalne mein dikkat', 'चलने में', 'शारीरिक'],
        'Mental or intellectual': ['mental disability', 'intellectual disability', 'मानसिक', 'बौद्धिक'],
        'Multiple disability': ['multiple disability', 'बहु विकलांगता', 'एक से अधिक विकलांगता'] } },
  ],
};

export const CENSUS_SAMPLES = [
  ['Census visit', 'Mera naam Ramesh Kumar hai. Makaan number 42 hai. Ghar mein paanch log hain. Paani handpump se aata hai. Bijli hai. Apna toilet hai. Mobile hai. Main mukhiya hoon, purush, umar 45 saal. Shadishuda hoon. Dharm Hindu hai. General category. Matric pass hoon. Koi viklangta nahi.'],
];
