// Site content. Edit freely; the page renders from this file.
// Lists show in the order they are written here.
window.SITE = {
  // Paste the YouTube id for the AAPT talk here (the part after "v=").
  talkVideo: '',
  talkFallback: 'https://www.linkedin.com/in/omkarmamid/recent-activity/all/',

  // What I'm working on right now.
  now: [
    {
      year: '2026', name: 'Prism',
      text: 'A desk lamp with a projector and a camera inside. It projects a computer onto your desk that you can touch, and it can see your paper, your books and your hands. It checks math homework, teaches piano and plays games. I cofounded it with Jonathan Solomon and built the hardware and software. Our videos of it have about 900k views, and we’re taking preorders for the first 50, which we plan to ship in April 2027.',
      clips: [
        ['assets/prism/homework', 'Prism marking up a math problem on a paper notebook'],
        ['assets/prism/piano', 'Prism lighting up the next key on a piano'],
        ['assets/prism/games', 'Two people playing a game projected on a table'],
      ],
      links: [['meetprism.co', 'https://meetprism.co'], ['Purdue HIVE', 'https://engineering.purdue.edu/HIVE/Ventures/ventures-pages/prism.html']],
    },
    {
      year: '2025', name: 'CalcGPT',
      text: 'An AI math tutor that walks you through problems step by step. I started it in high school and run it with Nihar Bagkar. It has over 2,000 users and a partnership with Desmos. It took 2nd at Dream Learn Pitch in 2025 and 3rd at Purdue’s New Venture Challenge in 2026, which came with $10,000.',
      links: [['calcgpt.ai', 'https://calcgpt.ai'], ['Purdue news', 'https://www.purdue.edu/newsroom/2026/Q2/purdue-student-entrepreneurs-receive-50000-from-purdue-innovates-incubator/']],
    },
    {
      year: '2026', name: 'Vertical farm',
      text: 'We’re building an AI that grows plants on its own. It looks at the plant through two cameras, decides what it needs, then runs the water and the light. I lead hardware and AI for the team in Purdue’s VIP program, and I’m co-president of the vertical farming club in Indianapolis.',
      links: [['GitHub', 'https://github.com/CoolGuy2982/VIP-Vertical-Farm']],
    },
  ],

  experience: [
    {
      year: '2025–now', name: 'Purdue CATALYST Lab',
      text: 'Research co-lead. I study how AI can help people learn physics, with Prof. Sanjay Rebello and Dr. Amogh Sirnoorkar. We also built a practice exam site for Purdue’s intro physics course, where students work problems on a whiteboard and an AI grades them and gives feedback. Hundreds of students have used it.',
    },
    {
      year: '2023–2024', name: 'DeAP Learning',
      text: 'AI engineering intern. I joined early, and worked on function calling, fine-tuning and vector databases for study tools with over 6,500 monthly users.',
    },
    {
      year: '2023–2025', name: 'Firley',
      text: 'Cofounder. I led a team of 8 using AI on environmental problems. EcoLens and MicroLens came out of it.',
    },
  ],

  projects: [
    {
      year: '2026', name: 'Saguaro',
      text: 'A Python library for AI that acts before you ask it to. I also fine-tuned Gemma 3n with LoRA on sensor data, so a model small enough to run on a device can watch the readings and decide when to step in.',
      links: [['PyPI', 'https://pypi.org/project/saguaro/'], ['Hugging Face', 'https://huggingface.co/Firley/Saguaro-1.0-2b'], ['GitHub', 'https://github.com/CoolGuy2982/saguaro']],
    },
    {
      year: '2026', name: 'SaaSy',
      text: 'You describe a software business and it tries to build, launch and run it for you.',
      links: [['GitHub', 'https://github.com/CoolGuy2982/saasy-ai']],
    },
    {
      year: '2026', name: 'WikiWorld',
      text: 'Wikipedia laid out as a 3D map you can fly through.',
      links: [['GitHub', 'https://github.com/CoolGuy2982/WikiWorld']],
    },
    {
      year: '2026', name: 'Relay',
      text: 'My team’s entry in the Cummins Xtern Challenge. It helps field technicians work through a repair and lets their managers review it, using open source AI models.',
      links: [['GitHub', 'https://github.com/CoolGuy2982/fieldassist-ai']],
    },
    {
      year: '2026', name: 'Frontier',
      text: 'An AI research assistant that helps you come up with a hypothesis, run the experiment and write up what you found. Built with Gemini 3.',
      links: [['GitHub', 'https://github.com/CoolGuy2982/AI-Researcher']],
    },
    {
      year: '2026', name: 'Autobiography AI',
      text: 'It interviews you and drafts a book about your life. You can start it off with a resume or a journal. Built on Cloudflare and Gemini.',
      links: [['GitHub', 'https://github.com/CoolGuy2982/cf_ai_autobiography_omkar']],
    },
    {
      year: '2025', name: 'ClosetHaus',
      text: 'Try on outfits with AI, using Nano Banana.',
      links: [['GitHub', 'https://github.com/CoolGuy2982/ClosetHaus']],
    },
    {
      year: '2025', name: 'Proto',
      text: 'An assistant that watches your screen and helps without being asked. I made it with Shreeya Vishram Sarurkar and Emily Feng at Purdue’s Hello World hackathon, where we took 3rd in the advanced track.',
      links: [['GitHub', 'https://github.com/CoolGuy2982/Proto']],
    },
    {
      year: '2024', name: 'MicroLens',
      text: 'We worked with a pathology lab to see if AI could make microscopy easier to read. Our algorithm split a slide image into segments and a language model named the parts of the cell.',
      links: [],
    },
    {
      year: '2024', name: 'EcoLens',
      text: 'Take a picture of something to find out if you can recycle it, where to take it, what you could make from it and what to buy instead. It took 3rd in the advanced app category at the CS Base Climate Hackathon, and I entered it in Google’s Gemini API Developer Competition.',
      links: [['Competition page', 'https://ai.google.dev/competition/projects/ecolens-2'], ['GitHub', 'https://github.com/CoolGuy2982/Eco']],
    },
    {
      year: '2024', name: 'Google AQA RAG',
      text: 'Ask questions about a folder of PDFs, answered with Google’s AQA model.',
      links: [['GitHub', 'https://github.com/CoolGuy2982/Google-AI-RAG']],
    },
    {
      year: '2024', name: 'Recycle AI',
      text: 'Upload a photo of something and get ideas and steps for recycling it.',
      links: [['GitHub', 'https://github.com/CoolGuy2982/Recycle-AI']],
    },
  ],

  awards: [
    ['2026', '3rd place and $10,000 at Purdue’s New Venture Challenge, with CalcGPT'],
    ['2026', 'Presented at the Purdue Undergraduate Research Conference'],
    ['2025', '3rd place in the advanced track at Purdue’s Hello World Hackathon, with Proto'],
    ['2025', '2nd place at Dream Learn Pitch, a national business pitch competition, with CalcGPT'],
    ['2024', '3rd place in the advanced app category at the CS Base Climate Hackathon, with EcoLens, out of more than 420 people'],
  ],
};
