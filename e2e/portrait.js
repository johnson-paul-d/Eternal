/** Draws a stand-in portrait inside a web page, so the checks need no photo of a real person. Returns base64. */
export async function drawPortrait() {
  const c = Object.assign(document.createElement('canvas'), { width: 1800, height: 2000 });
  const x = c.getContext('2d');
  const shade = (from, to, stops) => { const g = x.createLinearGradient(...from, ...to); stops.forEach(([at, colour]) => g.addColorStop(at, colour)); return g; };
  const oval = (cx, cy, rx, ry, fill, turn = 0) => { x.fillStyle = fill; x.beginPath(); x.ellipse(cx, cy, rx, ry, turn, 0, 7); x.fill(); };
  x.fillStyle = shade([0, 0], [1800, 2000], [[0, '#23484a'], [0.45, '#3d6f6d'], [1, '#132a2e']]);
  x.fillRect(0, 0, 1800, 2000);
  x.translate(100, 0);
  x.filter = 'blur(60px)';
  for (const [cx, cy, r, fill] of [[1250, 420, 230, '#e8b77a66'], [1420, 900, 160, '#f1cf9a44'], [250, 300, 190, '#7fb5ae55'], [180, 1100, 240, '#0c1d2088'], [1050, 200, 120, '#ffe6c455']]) oval(cx, cy, r, r, fill);
  x.filter = 'blur(3px)';
  x.fillStyle = shade([300, 1300], [1300, 2000], [[0, '#1b1e26'], [0.6, '#2b303c'], [1, '#14161c']]);
  x.beginPath(); x.moveTo(150, 2000); x.bezierCurveTo(190, 1580, 420, 1470, 640, 1400); x.lineTo(960, 1400); x.bezierCurveTo(1190, 1470, 1420, 1570, 1470, 2000); x.fill();
  x.fillStyle = '#e9e4da'; x.beginPath(); x.moveTo(655, 1405); x.lineTo(800, 1690); x.lineTo(945, 1405); x.fill();
  x.fillStyle = shade([600, 1100], [1000, 1500], [[0, '#a06d50'], [1, '#7c4f39']]);
  x.beginPath(); x.moveTo(665, 1180); x.lineTo(660, 1420); x.quadraticCurveTo(800, 1560, 940, 1420); x.lineTo(935, 1180); x.fill();
  oval(800, 800, 345, 420, '#17110f'); oval(800, 1010, 365, 330, '#17110f');
  oval(800, 930, 232, 318, shade([560, 700], [1050, 1200], [[0, '#d9a27e'], [0.55, '#c0845f'], [1, '#8f5b41']]));
  x.fillStyle = '#17110f'; x.beginPath(); x.moveTo(560, 900); x.bezierCurveTo(560, 560, 1050, 520, 1045, 900); x.bezierCurveTo(960, 720, 760, 700, 700, 720); x.bezierCurveTo(620, 760, 590, 820, 560, 900); x.fill();
  x.filter = 'blur(5px)';
  for (const eye of [705, 895]) { oval(eye, 925, 34, 13, '#2a1712'); x.fillRect(eye - 46, 872, 92, 9); }
  x.strokeStyle = '#7a4532'; x.lineWidth = 9; x.beginPath(); x.arc(800, 1035, 78, 0.35, Math.PI - 0.35); x.stroke();
  x.filter = 'blur(70px)'; oval(960, 860, 110, 280, '#ffdcb055', 0.2);
  return c.toDataURL('image/jpeg', 0.92).split(',')[1];
}

export const WORDS = [
  ['Meera Nair', 'You made the hard days feel lighter. Thank you for every patient answer and every terrible pun.'],
  ['Joseph', 'Best manager I have ever had.'],
  ['Arjun Menon', 'Six years, four offices, one legendary spreadsheet. The place will not be the same without you.'],
  ['Fatima Sheikh', 'You taught me that asking a good question is worth more than having a quick answer. I will carry that with me wherever I go. Wishing you every happiness in the next chapter, and please keep in touch.'],
  ['Daniel', 'Go shine.'],
  ['Sneha R', 'Thank you for believing in me before I did.'],
  ['Karthik', 'நீங்கள் எங்களுக்கு ஒரு சிறந்த வழிகாட்டி. உங்கள் புதிய பயணத்திற்கு மனமார்ந்த வாழ்த்துகள்!'],
  ['Rohit Verma', 'आपके साथ काम करना मेरे लिए सम्मान की बात रही। नई शुरुआत के लिए ढेर सारी शुभकामनाएँ।'],
  ['Lakshmi', 'Who will bring the good biscuits now? 🍪😭'],
  ['Tom', '<img src=x onerror=alert(1)> & a brave move. "Good luck"!'],
  ['Ananya', 'I still use the notes you gave me in my first week. They are taped inside my notebook.'],
  ['Vikram Iyer', 'Calm in every storm. That is rare.'],
  ['Divya', 'Keep laughing that laugh. We could hear it from the car park and it always made the day better.'],
  ['Imran', 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft was easier than our first release.'],
  ['Grace', 'Kind first, brilliant second. Never change the order.'],
  ['Nikhil S', 'Thank you for the honest feedback, even when I did not want to hear it. Especially then.'],
  ['Pooja', 'You always remembered birthdays. All of them. Even mine, and I never told anyone.'],
  ['Sam', 'See you at the top.'],
  ['Revathi Krishnan', 'From my interview to my first promotion, you were in the room for all of it. I am so grateful for the standard you set and the way you made it feel possible.'],
  ['Aditya', 'The team you built will keep going, because you built it properly.'],
  ['Zoya', 'More coffee soon, please.'],
  ['Manoj', 'I have never seen anyone turn a tense meeting around the way you do. One sentence and everybody could breathe again.'],
  ['Priyanka', 'Thank you for making space for the quiet ones.'],
  ['Harish', 'You said "ship it" on a Friday once. Once.'],
  ['Emily Carter', 'Working across time zones with you never felt like distance.'],
  ['Suresh', 'A leader who listens. We were lucky.'],
  ['Neha', 'My favourite memory is the offsite when the projector failed and you told the whole story with a marker and three napkins.'],
  ['Bala', 'Wishing you mornings without alarms.'],
  ['Chitra', 'You have a gift for noticing people. Thank you for noticing me.'],
  ['Farhan', 'Good luck, boss!'],
  ['Kavya', 'Every new joiner should get a week with you. It would save us a year of training.'],
  ['Leo', 'Thank you for the music in the late nights.'],
  ['Mohan Das', 'I hope the next place knows how lucky it is. If they do not, call us and we will come and tell them in person.'],
  ['Ritu', 'You never once made anyone feel small.'],
  ['Sanjay', 'To new beginnings, and old friends.'],
  ['Tara', 'The best compliment I ever got at work was from you. I still think about it on bad days.'],
  ['Uma', 'Thank you. For all of it.'],
  ['Varun', 'You fixed the process, the printer and occasionally my mood.'],
];
