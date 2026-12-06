// Offline Safety Kit: India helplines (tap to call), first-response guides in English / Hindi / Kannada,
// and a go-bag checklist that is saved on this device. Everything is static text, so it works with no network.
import { icon } from '../ui.js';
import { escapeHtml as esc } from '../util.js';
import { pageHead } from './common.js';

const HELPLINES = [
  ['112', 'National emergency number'], ['100', 'Police'], ['101', 'Fire'], ['108', 'Ambulance (most states)'],
  ['1070', 'State disaster helpline'], ['1078', 'District disaster helpline'], ['1091', 'Women helpline'], ['1098', 'Child helpline'],
];

const LANGS = { en: 'English', hi: 'हिन्दी', kn: 'ಕನ್ನಡ' };

const GUIDES = [
  { id: 'flood', ico: 'layers', title: { en: 'Flood', hi: 'बाढ़', kn: 'ಪ್ರವಾಹ' }, steps: {
    en: ['Move to higher ground immediately.', 'Never walk or drive through flowing water.', 'Switch off electricity and gas if it is safe to do so.', 'Keep documents, medicines, phone and power bank in a waterproof bag.', 'Drink only boiled or treated water.'],
    hi: ['तुरंत ऊँची जगह पर जाएँ।', 'बहते पानी में पैदल या गाड़ी से न जाएँ।', 'सुरक्षित हो तो बिजली और गैस बंद करें।', 'दस्तावेज़, दवाइयाँ, फ़ोन और पावर बैंक वॉटरप्रूफ़ थैले में रखें।', 'केवल उबला या शुद्ध किया हुआ पानी पिएँ।'],
    kn: ['ತಕ್ಷಣ ಎತ್ತರದ ಪ್ರದೇಶಕ್ಕೆ ಹೋಗಿ.', 'ಹರಿಯುವ ನೀರಿನಲ್ಲಿ ನಡೆಯಬೇಡಿ ಅಥವಾ ವಾಹನ ಓಡಿಸಬೇಡಿ.', 'ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ವಿದ್ಯುತ್ ಮತ್ತು ಗ್ಯಾಸ್ ಆಫ್ ಮಾಡಿ.', 'ದಾಖಲೆಗಳು, ಔಷಧಿ, ಫೋನ್ ಮತ್ತು ಪವರ್ ಬ್ಯಾಂಕ್ ಅನ್ನು ಜಲನಿರೋಧಕ ಚೀಲದಲ್ಲಿ ಇಡಿ.', 'ಕುದಿಸಿದ ಅಥವಾ ಶುದ್ಧೀಕರಿಸಿದ ನೀರನ್ನು ಮಾತ್ರ ಕುಡಿಯಿರಿ.'] } },
  { id: 'quake', ico: 'incidents', title: { en: 'Earthquake', hi: 'भूकंप', kn: 'ಭೂಕಂಪ' }, steps: {
    en: ['Drop, Cover, Hold On: get under sturdy furniture and protect your head.', 'Stay away from windows. Do not use lifts.', 'If outdoors, move to an open area away from buildings and wires.', 'Expect aftershocks. Leave damaged buildings.', 'If you smell gas, do not light any flame.'],
    hi: ['झुकें, ढकें, पकड़ें: मज़बूत फ़र्नीचर के नीचे जाकर सिर बचाएँ।', 'खिड़कियों से दूर रहें। लिफ़्ट का उपयोग न करें।', 'बाहर हों तो इमारतों और तारों से दूर खुली जगह पर जाएँ।', 'आफ्टरशॉक की आशंका रखें। क्षतिग्रस्त इमारत से निकल जाएँ।', 'गैस की गंध हो तो आग न जलाएँ।'],
    kn: ['ಬಗ್ಗಿ, ಮುಚ್ಚಿಕೊಳ್ಳಿ, ಹಿಡಿದುಕೊಳ್ಳಿ: ಗಟ್ಟಿಯಾದ ಪೀಠೋಪಕರಣದ ಕೆಳಗೆ ಹೋಗಿ ತಲೆಯನ್ನು ರಕ್ಷಿಸಿಕೊಳ್ಳಿ.', 'ಕಿಟಕಿಗಳಿಂದ ದೂರವಿರಿ. ಲಿಫ್ಟ್ ಬಳಸಬೇಡಿ.', 'ಹೊರಗಿದ್ದರೆ ಕಟ್ಟಡ ಮತ್ತು ತಂತಿಗಳಿಂದ ದೂರದ ಬಯಲಿಗೆ ಹೋಗಿ.', 'ಮರುಕಂಪನ ನಿರೀಕ್ಷಿಸಿ. ಹಾನಿಗೊಂಡ ಕಟ್ಟಡದಿಂದ ಹೊರಬನ್ನಿ.', 'ಗ್ಯಾಸ್ ವಾಸನೆ ಇದ್ದರೆ ಬೆಂಕಿ ಹಚ್ಚಬೇಡಿ.'] } },
  { id: 'fire', ico: 'alert', title: { en: 'Fire', hi: 'आग', kn: 'ಬೆಂಕಿ' }, steps: {
    en: ['Alert everyone and leave at once. Do not stop for belongings.', 'Stay low under smoke. Feel doors with the back of your hand before opening.', 'Never use lifts.', 'If your clothes catch fire: stop, drop and roll.', 'Call 101 (fire) or 112 once you are outside.'],
    hi: ['सबको सचेत करें और तुरंत बाहर निकलें। सामान के लिए न रुकें।', 'धुएँ में झुककर चलें। दरवाज़ा खोलने से पहले हाथ के पिछले हिस्से से छूकर देखें।', 'लिफ़्ट का उपयोग कभी न करें।', 'कपड़ों में आग लगे तो रुकें, ज़मीन पर लेटें और लोटें।', 'बाहर पहुँचकर 101 (दमकल) या 112 पर कॉल करें।'],
    kn: ['ಎಲ್ಲರಿಗೂ ಎಚ್ಚರಿಸಿ ತಕ್ಷಣ ಹೊರಗೆ ಬನ್ನಿ. ವಸ್ತುಗಳಿಗಾಗಿ ನಿಲ್ಲಬೇಡಿ.', 'ಹೊಗೆಯಲ್ಲಿ ಬಗ್ಗಿ ಚಲಿಸಿ. ಬಾಗಿಲು ತೆರೆಯುವ ಮೊದಲು ಕೈಯ ಹಿಂಭಾಗದಿಂದ ಮುಟ್ಟಿ ನೋಡಿ.', 'ಲಿಫ್ಟ್ ಎಂದಿಗೂ ಬಳಸಬೇಡಿ.', 'ಬಟ್ಟೆಗೆ ಬೆಂಕಿ ಹತ್ತಿದರೆ ನಿಲ್ಲಿ, ನೆಲಕ್ಕೆ ಬಿದ್ದು ಉರುಳಿ.', 'ಹೊರಗೆ ಬಂದ ಮೇಲೆ 101 (ಅಗ್ನಿಶಾಮಕ) ಅಥವಾ 112 ಗೆ ಕರೆ ಮಾಡಿ.'] } },
  { id: 'heat', ico: 'thermal', title: { en: 'Heatstroke', hi: 'लू लगना', kn: 'ಬಿಸಿಲಾಘಾತ' }, steps: {
    en: ['Move the person to shade or a cool place and call 108 or 112.', 'Remove extra clothing. Cool the body with wet cloths and fanning.', 'If awake, give small sips of water or ORS.', 'If unconscious or confused, give nothing to drink.', 'Heatstroke is an emergency. Get medical help even if they seem better.'],
    hi: ['व्यक्ति को छाया या ठंडी जगह ले जाएँ और 108 या 112 पर कॉल करें।', 'अतिरिक्त कपड़े हटाएँ। गीले कपड़े और पंखे से शरीर ठंडा करें।', 'होश में हो तो थोड़ा-थोड़ा पानी या ORS दें।', 'बेहोश या भ्रमित हो तो कुछ न पिलाएँ।', 'लू लगना आपातकाल है। सुधार दिखे तब भी डॉक्टर को दिखाएँ।'],
    kn: ['ವ್ಯಕ್ತಿಯನ್ನು ನೆರಳಿಗೆ ಅಥವಾ ತಂಪಾದ ಸ್ಥಳಕ್ಕೆ ಕರೆದೊಯ್ದು 108 ಅಥವಾ 112 ಗೆ ಕರೆ ಮಾಡಿ.', 'ಹೆಚ್ಚುವರಿ ಬಟ್ಟೆ ತೆಗೆಯಿರಿ. ಒದ್ದೆ ಬಟ್ಟೆ ಮತ್ತು ಗಾಳಿಯಿಂದ ದೇಹ ತಂಪಾಗಿಸಿ.', 'ಎಚ್ಚರವಿದ್ದರೆ ಸ್ವಲ್ಪ ಸ್ವಲ್ಪ ನೀರು ಅಥವಾ ORS ಕೊಡಿ.', 'ಪ್ರಜ್ಞೆ ಇಲ್ಲದಿದ್ದರೆ ಅಥವಾ ಗೊಂದಲದಲ್ಲಿದ್ದರೆ ಏನನ್ನೂ ಕುಡಿಸಬೇಡಿ.', 'ಬಿಸಿಲಾಘಾತ ತುರ್ತು ಪರಿಸ್ಥಿತಿ. ಸುಧಾರಿಸಿದರೂ ವೈದ್ಯರನ್ನು ಕಾಣಿ.'] } },
  { id: 'bleed', ico: 'sos', title: { en: 'Severe bleeding', hi: 'तेज़ रक्तस्राव', kn: 'ತೀವ್ರ ರಕ್ತಸ್ರಾವ' }, steps: {
    en: ['Press firmly on the wound with a clean cloth and keep pressing.', 'Do not remove a soaked cloth. Add more on top.', 'Raise the injured limb if possible.', 'Call 108 or 112.', 'Keep the person warm and still.'],
    hi: ['साफ़ कपड़े से घाव को मज़बूती से दबाएँ और दबाए रखें।', 'भीगा कपड़ा न हटाएँ। ऊपर और कपड़ा रखें।', 'संभव हो तो घायल अंग ऊपर उठाएँ।', '108 या 112 पर कॉल करें।', 'व्यक्ति को गर्म और शांत रखें।'],
    kn: ['ಸ್ವಚ್ಛ ಬಟ್ಟೆಯಿಂದ ಗಾಯವನ್ನು ಗಟ್ಟಿಯಾಗಿ ಒತ್ತಿ ಹಿಡಿಯಿರಿ.', 'ತೊಯ್ದ ಬಟ್ಟೆಯನ್ನು ತೆಗೆಯಬೇಡಿ. ಮೇಲೆ ಇನ್ನಷ್ಟು ಬಟ್ಟೆ ಇಡಿ.', 'ಸಾಧ್ಯವಾದರೆ ಗಾಯಗೊಂಡ ಅಂಗವನ್ನು ಮೇಲಕ್ಕೆತ್ತಿ.', '108 ಅಥವಾ 112 ಗೆ ಕರೆ ಮಾಡಿ.', 'ವ್ಯಕ್ತಿಯನ್ನು ಬೆಚ್ಚಗೆ ಮತ್ತು ಶಾಂತವಾಗಿ ಇರಿಸಿ.'] } },
];

const BAG = ['Drinking water (3 litres per person per day)', 'Dry food and ORS packets', 'Medicines and a basic first-aid kit', 'Torch and spare batteries', 'Power bank and charging cable', 'Copies of ID and key documents (waterproof bag)', 'Cash in small notes', 'Whistle', 'Warm clothes / blanket', 'Written emergency contact numbers'];

export async function render(el, ctx) {
  let lang = ctx.settings.lang && LANGS[ctx.settings.lang] ? ctx.settings.lang : 'en';
  const kit = { ...(ctx.settings.kit || {}) };

  const draw = () => {
    el.innerHTML = `${pageHead('Safety Kit', 'Works fully offline. Tap a number to call.', `<div class="tabs" role="tablist" style="margin:0">${Object.entries(LANGS).map(([k, v]) => `<button class="btn small ${k === lang ? 'active' : ''}" data-lang="${k}">${v}</button>`).join('')}</div>`)}
      <div class="notice warn">${icon('alert', 18)}<div>Call <b>112</b> first when you can. These are general first-response tips, not a replacement for trained help. Verify local numbers for your area.</div></div>
      <div class="card"><h2>${icon('sos')} Helplines (India)</h2>
        <div class="kit-lines">${HELPLINES.map(([n, l]) => `<a class="btn ${n === '112' ? 'danger' : ''}" href="tel:${n}"><b>${n}</b><span class="small">${esc(l)}</span></a>`).join('')}</div></div>
      ${GUIDES.map((g) => `<details class="card kit-guide"><summary><h2>${icon(g.ico)} ${esc(g.title[lang])}</h2></summary>
        <ol class="steps">${g.steps[lang].map((s) => `<li>${esc(s)}</li>`).join('')}</ol></details>`).join('')}
      <div class="card"><h2>${icon('check')} Go-bag checklist</h2>
        <p class="muted small">Ticks are saved on this device. ${Object.values(kit).filter(Boolean).length} of ${BAG.length} packed.</p>
        ${BAG.map((b, i) => `<label class="check"><input type="checkbox" data-bag="${i}" ${kit[i] ? 'checked' : ''}> ${esc(b)}</label>`).join('')}</div>`;
    el.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', async () => { lang = b.dataset.lang; await ctx.saveSettings({ lang }); draw(); }));
    el.querySelectorAll('[data-bag]').forEach((c) => c.addEventListener('change', async () => { kit[c.dataset.bag] = c.checked; await ctx.saveSettings({ kit: { ...kit } }); draw(); }));
  };
  draw();
}
