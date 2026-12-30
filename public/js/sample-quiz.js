export const sampleQuiz = {
  title: 'Office general knowledge',
  questions: [
    { text: 'What is the capital of Australia?', answers: ['Sydney', 'Melbourne', 'Canberra', 'Perth'], correct: 2, timeLimit: 20 },
    { text: 'How many bits are in a byte?', answers: ['4', '8', '16', '32'], correct: 1, timeLimit: 10 },
    { text: 'Which planet is closest to the Sun?', answers: ['Mercury', 'Venus', 'Earth', 'Mars'], correct: 0, timeLimit: 20 },
    { text: 'Sound travels faster in water than in air.', answers: ['True', 'False'], correct: 0, timeLimit: 10 },
    { text: 'Who painted the Mona Lisa?', answers: ['Michelangelo', 'Claude Monet', 'Vincent van Gogh', 'Leonardo da Vinci'], correct: 3, timeLimit: 20 },
    { text: 'In which year did a person first walk on the Moon?', answers: ['1959', '1965', '1969', '1975'], correct: 2, timeLimit: 20 },
    { text: 'What is the chemical symbol for gold?', answers: ['Go', 'Au', 'Ag', 'Gd'], correct: 1, timeLimit: 20 },
    { text: 'Which is the largest ocean on Earth?', answers: ['Atlantic', 'Indian', 'Arctic', 'Pacific'], correct: 3, timeLimit: 20 },
    { text: 'How many sides does a hexagon have?', answers: ['Five', 'Six', 'Eight'], correct: 1, timeLimit: 10 },
    { text: 'How many minutes are there in one day?', answers: ['1,440', '1,240', '2,400', '3,600'], correct: 0, timeLimit: 30, double: true },
  ].map((question) => ({ double: false, image: '', ...question })),
};
