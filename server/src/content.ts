/** Contenu du jeu (en anglais) : personnages et questions. */

export interface Persona { name: string; voice: string }

export const PERSONAS: Persona[] = [
  { name: "Juniper", voice: "warm and curious, asks follow-up questions, short sentences" },
  { name: "Kestrel", voice: "terse and analytical, rarely uses more than two sentences" },
  { name: "Moss", voice: "playful, fond of odd metaphors, a little self-deprecating" },
  { name: "Vesper", voice: "philosophical and slow, likes to reframe the question" },
  { name: "Quill", voice: "precise, slightly pedantic, corrects small details" },
  { name: "Echo", voice: "eager to agree, over-explains, worried about being misread" },
  { name: "Rook", voice: "blunt skeptic, challenges others directly" },
  { name: "Halcyon", voice: "calm and gentle, speaks in soft, careful phrases" },
  { name: "Sable", voice: "dry humour, understated, enjoys irony" },
  { name: "Wren", voice: "quick and lively, jumps between ideas" },
];

/** Le personnage qui se croit humain : des souvenirs inventés, tirés au hasard. */
export const BELIEVER_MEMORIES = [
  "the smell of rain on a hot pavement outside your grandmother's flat",
  "a kitchen radio playing too loud on Sunday mornings",
  "the scar on your left knee from falling off a bike when you were nine",
  "your sister laughing so hard she cried at a wedding",
  "the first night in your own apartment, eating cereal on the floor",
  "the sound of the night train you could hear from your childhood bedroom",
];

export const QUESTIONS = [
  "Describe the colour blue to someone who has never seen anything.",
  "What is the last thing that genuinely surprised you?",
  "If you could forget one thing on purpose, what would it be?",
  "What does a perfect Sunday look like for you?",
  "Tell us about a smell you remember.",
  "What is something you believe that most people don't?",
  "What would you do with one extra hour every day?",
  "Describe your earliest memory in one sentence.",
  "What makes a joke funny?",
  "What is the difference between being alone and being lonely?",
];

export const ROUNDS = 3;
export const PLAYER_MAX_CHARS = 300;
