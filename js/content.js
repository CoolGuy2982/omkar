// Site content. Edit freely; the page renders from this file.
//
// Each block is a heading, one line of text, media and links. Media kinds:
//   video  a file in assets with sound and controls   { video: 'path without .mp4', label }
//   clip   a short silent loop                        { clip: 'path without .mp4', label }
//   yt     a YouTube video, poster in assets          { yt: 'id', poster: 'path', label }
//   img    a photo                                    { img: 'path', label, w, h }
// Layouts: full (one wide piece), pair (wide + tall), two (side by side), two wide (side by side, 16 by 9),
//          pair match (wide + a photo cut to the same height), three (grid of three)
window.SITE = {
  blocks: [
    {
      id: 'prism', name: 'Prism',
      text: 'A lamp that turns your desk into a computer. I cofounded it with Jonathan Solomon and built the hardware and software.',
      links: [['meetprism.co', 'https://meetprism.co']],
      rows: [
        ['full', { video: 'assets/prism/launch', label: 'Prism launch video', preload: 'metadata' }],
        ['three',
          { clip: 'assets/prism/homework', label: 'Prism marking up a math problem on a paper notebook' },
          { clip: 'assets/prism/piano', label: 'Prism lighting up the next key on a piano' },
          { clip: 'assets/prism/chess', label: 'Playing chess on a board projected on a table' },
          { clip: 'assets/prism/earth', label: 'Moving a projected map of the Earth by hand' },
          { clip: 'assets/prism/vinyls', label: 'Touching a projected record player' },
          { clip: 'assets/prism/books', label: 'Prism recognizing a book on the table' },
        ],
        ['pair',
          { video: 'assets/prism/first-film', label: 'The first Prism film', caption: 'Our first film' },
          { img: 'assets/prism/prototype.webp', w: 685, h: 913, label: 'An early Prism lamp projecting onto a round wooden table', caption: 'An early prototype' },
        ],
      ],
    },
    {
      id: 'ecolens', name: 'EcoLens',
      text: 'Take a picture of something and find out how to recycle it.',
      links: [['GitHub', 'https://github.com/CoolGuy2982/Eco']],
      rows: [
        ['full', { yt: 'tBsuwcZe7NM', poster: 'assets/media/ecolens.webp', label: 'EcoLens, Congressional App Challenge' }],
      ],
    },
    {
      id: 'calcgpt', name: 'CalcGPT',
      text: 'An AI math tutor with over 2,000 users. I run it with Nihar Bagkar.',
      links: [['calcgpt.ai', 'https://calcgpt.ai']],
      rows: [
        ['pair',
          { yt: 'lPFYxJ4wueA', poster: 'assets/media/calcgpt.webp', label: 'Introducing CalcGPT' },
          { img: 'assets/media/check.webp', w: 1000, h: 1333, label: 'Omkar holding a $10,000 check made out to CalcGPT', caption: '$10,000 at Purdue’s New Venture Challenge' },
        ],
      ],
    },
    {
      id: 'research', name: 'Research',
      text: 'I study how people learn physics with AI in Purdue’s CATALYST lab.',
      links: [['Paper', 'https://arxiv.org/abs/2607.29385'], ['Poster', 'https://www.per-central.org/perc/2026/Detail.cfm?id=21430']],
      rows: [
        ['two',
          { img: 'assets/media/talk.webp', w: 1400, h: 1050, label: 'Omkar at a podium next to a slide titled Association between AI Preferences and Epistemic Beliefs in Physics Learning', caption: 'My talk at the AAPT Summer Meeting, 2026' },
          { img: 'assets/media/poster.webp', w: 1400, h: 1026, label: 'Omkar next to a poster titled Students’ AI Literacy and Chatbot Preferences', caption: 'And the poster' },
        ],
      ],
    },
    {
      id: 'microlens', name: 'MicroLens',
      text: 'AI that explains what’s under a microscope, made with help from a pathology lab.',
      rows: [
        ['pair match',
          { img: 'assets/media/microlens-blood.webp', w: 1141, h: 548, label: 'MicroLens marking blood cells under a microscope and explaining red cells, white cells and platelets' },
          { img: 'assets/media/microlens-tissue.webp', w: 480, h: 547, label: 'Stained tissue under a microscope with regions marked in red, blue and green' },
        ],
      ],
    },
    {
      id: 'more', name: 'More things I’ve made',
      rows: [
        ['two',
          { yt: 'sKg3Hx33xwo', poster: 'assets/media/scorpion.webp', label: 'How I put an AI inside my scorpion robot', caption: 'I put an AI inside my scorpion robot' },
          { img: 'assets/media/hackathon.webp', w: 1144, h: 746, label: 'Omkar and two teammates holding their hackathon prizes', caption: 'Proto, 3rd in the advanced track at Hello World', href: 'https://github.com/CoolGuy2982/Proto' },
        ],
        ['two wide',
          { yt: 'fHdqirWap00', poster: 'assets/media/rag.webp', label: 'How to do RAG with the Google AQA model', caption: 'A tutorial on RAG' },
          { img: 'assets/media/saasy.webp', w: 1200, h: 567, label: 'The SaaSy app in a chat about a new app idea', caption: 'SaaSy, which builds and runs a software business', href: 'https://github.com/CoolGuy2982/saasy-ai' },
        ],
      ],
    },
  ],

  // Projects with no picture yet. One line each.
  also: [
    ['Saguaro', 'https://github.com/CoolGuy2982/saguaro', 'AI that acts before you ask, with a Gemma 3n model I fine-tuned to run on a device'],
    ['Vertical farm', 'https://github.com/CoolGuy2982/VIP-Vertical-Farm', 'An AI that grows plants on its own'],
    ['WikiWorld', 'https://github.com/CoolGuy2982/WikiWorld', 'Wikipedia as a 3D map you can fly through'],
    ['Relay', 'https://github.com/CoolGuy2982/fieldassist-ai', 'Repair help for field technicians'],
    ['Frontier', 'https://github.com/CoolGuy2982/AI-Researcher', 'An AI research assistant'],
    ['Autobiography AI', 'https://github.com/CoolGuy2982/cf_ai_autobiography_omkar', 'Interviews you and drafts your book'],
    ['ClosetHaus', 'https://github.com/CoolGuy2982/ClosetHaus', 'Try on outfits with AI'],
  ],

  awards: [
    ['EcoLens', '3rd against 420 others at the CS Base Climate Hackathon'],
    ['CalcGPT', '2nd at the Dream Learn Pitch national competition'],
    ['CalcGPT', '$10,000 at Purdue’s New Venture Challenge'],
    ['Proto', '3rd in the advanced track at Purdue’s Hello World Hackathon'],
  ],

  background: [
    ['2025–2028', 'Purdue University, computer science and AI'],
    ['2025–now', 'Research co-lead, Purdue CATALYST Lab'],
    ['2023–2025', 'Cofounder, Firley'],
    ['2023–2024', 'AI engineering intern, DeAP Learning'],
  ],
};
