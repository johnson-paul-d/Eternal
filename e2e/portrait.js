/** Draws a stand-in portrait inside a web page, so the checks need no photo of a real person. Returns base64. */
export async function drawPortrait() {
  const [W, H] = [1800, 2000];
  const layer = () => Object.assign(document.createElement('canvas'), { width: W, height: H });
  const c = layer();
  const x = c.getContext('2d');
  // Evening city lights, far out of focus.
  const sky = x.createLinearGradient(0, 0, W, H);
  [[0, '#1c3a40'], [0.45, '#3b6a6b'], [0.75, '#7a7a62'], [1, '#22343a']].forEach(([at, colour]) => sky.addColorStop(at, colour));
  x.fillStyle = sky; x.fillRect(0, 0, W, H);
  x.filter = 'blur(26px)';
  let seed = 9;
  const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 46; i++) {
    const r = 30 + random() * 95;
    x.fillStyle = ['#ffcf8a', '#ffe3b5', '#f2a65e', '#9fd6cf', '#d8f0ea'][Math.floor(random() * 5)] + ['30', '48', '66', '80'][Math.floor(random() * 4)];
    x.beginPath(); x.arc(random() * W, 250 + random() * 1300, r, 0, 7); x.fill();
  }
  x.filter = 'none';

  // A person in profile, looking towards the light.
  const figure = new Path2D('M1010 505 C1130 500 1215 575 1238 690 C1246 735 1240 760 1243 790 C1250 832 1292 872 1312 905 C1320 922 1306 934 1284 938 C1276 948 1284 962 1280 976 C1277 986 1268 990 1270 1000 C1276 1016 1272 1030 1260 1040 C1262 1084 1240 1112 1196 1114 C1150 1116 1112 1112 1086 1128 C1068 1180 1076 1236 1106 1290 C1170 1360 1330 1392 1440 1462 C1545 1530 1590 1700 1604 2000 L330 2000 C350 1720 410 1560 560 1470 C660 1410 746 1376 782 1300 C800 1256 796 1206 776 1160 C700 1110 668 1020 676 930 C640 900 612 850 622 790 C632 726 690 690 742 694 C770 580 880 508 1010 505 Z');
  const body = layer(); const b = body.getContext('2d');
  const tone = b.createLinearGradient(560, 700, 1330, 1000);
  [[0, '#120d0c'], [0.42, '#2c1a14'], [0.66, '#8a5539'], [0.86, '#d39a72'], [1, '#ffd9b0']].forEach(([at, colour]) => tone.addColorStop(at, colour));
  b.fillStyle = tone; b.fill(figure);
  b.save(); b.clip(figure); b.filter = 'blur(16px)';
  // Hair, tied back.
  b.fillStyle = '#140d0b';
  b.fill(new Path2D('M1040 480 C1150 500 1222 570 1232 668 C1180 640 1120 650 1090 720 C1070 790 1060 850 1010 900 C960 960 900 1010 830 1120 C740 1160 640 1040 640 930 C590 880 590 720 740 680 C780 560 900 470 1040 480 Z'));
  // Jaw and cheek in shade, then a dark coat.
  b.fillStyle = '#1b100cb0'; b.fill(new Path2D('M900 1010 C980 1060 1080 1100 1200 1116 L1100 1300 L760 1330 L790 1120 Z'));
  b.filter = 'blur(7px)';
  const coat = b.createLinearGradient(330, 1500, 1600, 1700);
  [[0, '#0c1116'], [0.6, '#18222a'], [0.9, '#3d4f58'], [1, '#8aa0a2']].forEach(([at, colour]) => coat.addColorStop(at, colour));
  b.fillStyle = coat; b.fill(new Path2D('M300 2010 C340 1700 420 1540 580 1462 C680 1412 760 1370 800 1330 C860 1420 1000 1450 1120 1330 C1190 1380 1340 1400 1450 1470 C1560 1540 1600 1720 1620 2010 Z'));
  b.filter = 'blur(5px)'; b.fillStyle = '#1d0f0a';
  b.beginPath(); b.ellipse(1196, 806, 30, 9, 0.12, 0, 7); b.fill(); b.fillRect(1150, 742, 84, 11); // closed eye and brow
  b.fillStyle = '#8c4a3a'; b.beginPath(); b.ellipse(1262, 984, 26, 9, 0, 0, 7); b.fill();
  b.restore();
  // Light catching the edge.
  b.save(); b.clip(figure); b.strokeStyle = '#ffe2bd'; b.lineWidth = 16; b.filter = 'blur(6px)'; b.globalAlpha = 0.85;
  b.stroke(new Path2D('M1010 505 C1130 500 1215 575 1238 690 C1246 735 1240 760 1243 790 C1250 832 1292 872 1312 905 C1320 922 1306 934 1284 938 C1276 948 1284 962 1280 976 C1277 986 1268 990 1270 1000 C1276 1016 1272 1030 1260 1040 C1262 1084 1240 1112 1196 1114'));
  b.globalAlpha = 0.5; b.stroke(new Path2D('M1106 1290 C1170 1360 1330 1392 1440 1462 C1545 1530 1590 1700 1604 2000'));
  b.restore();
  x.filter = 'blur(1.5px)'; x.translate(-120, -60); x.drawImage(body, 0, 60); x.drawImage(body, 0, 0);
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
