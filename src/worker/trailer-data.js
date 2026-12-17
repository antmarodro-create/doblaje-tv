// Tráilers curados y verificados con la API pública de oEmbed de YouTube.
// Todos son embeds oficiales/públicos: la app NO descarga ni redistribuye vídeo.
// `castellano:true` = doblaje confirmado en español de España (título/canal explícito).
// Verificación: oembed → 200 y sin «Latino»/«Subtitulado» en el título.
export const TRAILERS = [
  // ── Curados de la fase 2 ──
  {
    id: 'yt-devils-crest',
    youtubeId: 'BjHeiIVciI8',
    title: "Devils' Crest — tráiler oficial",
    movieTitle: "Devils' Crest",
    year: 2026,
    genre: 'Fantástico',
    castellano: true
  },
  {
    id: 'yt-bullet-bullet',
    youtubeId: '3cjg3JzpZnU',
    title: 'Bullet/Bullet — tráiler oficial',
    movieTitle: 'Bullet/Bullet',
    year: 2025,
    genre: 'Acción',
    castellano: true
  },
  {
    id: 'yt-sting',
    youtubeId: 'DTLPs7lqU2o',
    title: 'Sting — tráiler nº2 (castellano)',
    movieTitle: 'Sting',
    year: 2024,
    genre: 'Terror',
    castellano: true
  },
  {
    id: 'yt-shrek5-tes',
    youtubeId: 'ViecbnGJvzk',
    title: 'Shrek 5 — tráiler español',
    movieTitle: 'Shrek 5',
    year: 2026,
    genre: 'Animación',
    castellano: true
  },
  {
    id: 'yt-shrek5',
    youtubeId: 'eYFd-GVOpnA',
    title: 'Shrek 5 — tráiler oficial en español',
    movieTitle: 'Shrek 5',
    year: 2026,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-shrek4',
    youtubeId: 'v8RmZj7ZvKE',
    title: 'Shrek: felices para siempre — tráiler',
    movieTitle: 'Shrek: felices para siempre',
    year: 2010,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-rey-leon',
    youtubeId: 'HaCXaWeycsc',
    title: 'El Rey León (2019) — tráiler 2',
    movieTitle: 'El Rey León',
    year: 2019,
    genre: 'Aventuras',
    castellano: false
  },
  {
    id: 'yt-barbie',
    youtubeId: '_Xh33EN7rHs',
    title: 'Barbie — tráiler 4',
    movieTitle: 'Barbie',
    year: 2023,
    genre: 'Comedia',
    castellano: false
  },
  // ── Animación familiar (doblaje) ──
  {
    id: 'yt-nemo-cast',
    youtubeId: 'FLjOTiMqxvU',
    title: 'Buscando a Nemo — tráiler (castellano)',
    movieTitle: 'Buscando a Nemo',
    year: 2003,
    genre: 'Animación',
    castellano: true
  },
  {
    id: 'yt-nemo',
    youtubeId: 'ic53iM_WZWs',
    title: 'Buscando a Nemo — tráiler español',
    movieTitle: 'Buscando a Nemo',
    year: 2003,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-zootopolis',
    youtubeId: 'zlRRkwLVRyg',
    title: 'Zootrópolis — tráiler castellano (Disney España)',
    movieTitle: 'Zootrópolis',
    year: 2016,
    genre: 'Animación',
    castellano: true
  },
  {
    id: 'yt-encanto',
    youtubeId: 'n6coSgugB9k',
    title: 'Encanto — tráiler en español',
    movieTitle: 'Encanto',
    year: 2021,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-frozen',
    youtubeId: 'QTvcYow0Z5U',
    title: 'Frozen: El reino del hielo — tráiler oficial (Disney España)',
    movieTitle: 'Frozen: El reino del hielo',
    year: 2013,
    genre: 'Animación',
    castellano: true
  },
  {
    id: 'yt-frozen-hd',
    youtubeId: 'ymL_oOkjE5I',
    title: 'Frozen: El reino del hielo — tráiler HD',
    movieTitle: 'Frozen: El reino del hielo',
    year: 2013,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-frozen-1080',
    youtubeId: 'apNxwixsOYQ',
    title: 'Frozen: El reino del hielo — tráiler 1080p',
    movieTitle: 'Frozen: El reino del hielo',
    year: 2013,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-toy-story-4',
    youtubeId: 'Gwmkks1z_1M',
    title: 'Toy Story 4 — tráiler español',
    movieTitle: 'Toy Story 4',
    year: 2019,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-toy-story-4-tes',
    youtubeId: 'NN4Otz_DXMM',
    title: 'Toy Story 4 — teaser español',
    movieTitle: 'Toy Story 4',
    year: 2019,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-toy-story-3',
    youtubeId: 'Gc6N4K1G6cI',
    title: 'Toy Story 3 — tráiler español',
    movieTitle: 'Toy Story 3',
    year: 2010,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-coco',
    youtubeId: 'Ls3qswrdPsA',
    title: 'Coco — tráiler',
    movieTitle: 'Coco',
    year: 2017,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-gru',
    youtubeId: 'PsFIWexp79I',
    title: 'Gru, mi villano favorito — tráiler',
    movieTitle: 'Gru, mi villano favorito',
    year: 2010,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-gru-4',
    youtubeId: 'uhIYB5vqNmc',
    title: 'Gru 4: Mi villano favorito — tráiler final',
    movieTitle: 'Gru 4: Mi villano favorito',
    year: 2024,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-gru-4-tes',
    youtubeId: 'a0v3J_TNOdE',
    title: 'Mi villano favorito 4 — tráiler',
    movieTitle: 'Gru 4: Mi villano favorito',
    year: 2024,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-mario',
    youtubeId: 'gIoVIeU-S2I',
    title: 'Super Mario Bros: La película — tráiler castellano 🇪🇸',
    movieTitle: 'Super Mario Bros: La película',
    year: 2023,
    genre: 'Animación',
    castellano: true
  },
  {
    id: 'yt-madagascar',
    youtubeId: 'etU3eoohur4',
    title: 'Madagascar — tráiler',
    movieTitle: 'Madagascar',
    year: 2005,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-pinguinos',
    youtubeId: 'QlUjJM__eeg',
    title: 'Los pingüinos de Madagascar — teaser',
    movieTitle: 'Los pingüinos de Madagascar',
    year: 2014,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-kung-fu-panda',
    youtubeId: 'vRhMIpFu-Zw',
    title: 'Kung Fu Panda — tráiler español',
    movieTitle: 'Kung Fu Panda',
    year: 2008,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-dragon',
    youtubeId: 'xOAZTlwwh-I',
    title: 'Cómo entrenar a tu dragón — tráiler',
    movieTitle: 'Cómo entrenar a tu dragón',
    year: 2010,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-hotel-transilvania',
    youtubeId: 'OFRs8BJ7RSE',
    title: 'Hotel Transilvania — tráiler en castellano',
    movieTitle: 'Hotel Transilvania',
    year: 2012,
    genre: 'Animación',
    castellano: true
  },
  {
    id: 'yt-hotel-transilvania-4',
    youtubeId: 'rjA7GGsuUG4',
    title: 'Hotel Transilvania 4: Transformanía — tráiler oficial',
    movieTitle: 'Hotel Transilvania 4: Transformanía',
    year: 2021,
    genre: 'Animación',
    castellano: false
  },
  {
    id: 'yt-hotel-transilvania-4b',
    youtubeId: 'zCuggzzJ-YE',
    title: 'Hotel Transilvania 4 — tráiler español',
    movieTitle: 'Hotel Transilvania 4: Transformanía',
    year: 2021,
    genre: 'Animación',
    castellano: false
  },
  // ── Acción y aventuras ──
  {
    id: 'yt-piratas-mareas',
    youtubeId: 'cQf5s0fGvDI',
    title: 'Piratas del Caribe: En mareas misteriosas — tráiler castellano',
    movieTitle: 'Piratas del Caribe: En mareas misteriosas',
    year: 2011,
    genre: 'Aventuras',
    castellano: true
  },
  {
    id: 'yt-piratas-mareas-2',
    youtubeId: '9LnNVCJMWRY',
    title: 'Piratas del Caribe 4 — tráiler castellano',
    movieTitle: 'Piratas del Caribe: En mareas misteriosas',
    year: 2011,
    genre: 'Aventuras',
    castellano: true
  },
  {
    id: 'yt-jurassic-dominion',
    youtubeId: 'JsvxnC40050',
    title: 'Jurassic World: Dominion — tráiler (España)',
    movieTitle: 'Jurassic World: Dominion',
    year: 2022,
    genre: 'Acción',
    castellano: true
  },
  {
    id: 'yt-jurassic-dominion-2',
    youtubeId: 'lrrO8UTPT_4',
    title: 'Jurassic World: Dominion — tráiler 2 (España)',
    movieTitle: 'Jurassic World: Dominion',
    year: 2022,
    genre: 'Acción',
    castellano: true
  },
  {
    id: 'yt-jurassic-renacer',
    youtubeId: 'Nvr1i7ejfbQ',
    title: 'Jurassic World: El renacer — tráiler',
    movieTitle: 'Jurassic World: El renacer',
    year: 2025,
    genre: 'Acción',
    castellano: false
  },
  {
    id: 'yt-sonic',
    youtubeId: 'UFxaoO1vyAs',
    title: 'Sonic, la película — tráiler español',
    movieTitle: 'Sonic, la película',
    year: 2019,
    genre: 'Acción',
    castellano: false
  },
  {
    id: 'yt-sonic-3',
    youtubeId: 'CqeJ9g37Ms8',
    title: 'Sonic 3 — tráiler castellano',
    movieTitle: 'Sonic 3',
    year: 2024,
    genre: 'Acción',
    castellano: true
  },
  {
    id: 'yt-sonic-4',
    youtubeId: 'GlnKfUuUbs8',
    title: 'Sonic 4 — tráiler oficial en español',
    movieTitle: 'Sonic 4',
    year: 2027,
    genre: 'Acción',
    castellano: false
  },
  {
    id: 'yt-mi8',
    youtubeId: 'mHV67lQviME',
    title: 'Misión Imposible: Sentencia Final — tráiler 2 oficial',
    movieTitle: 'Misión Imposible: Sentencia Final',
    year: 2025,
    genre: 'Acción',
    castellano: false
  },
  {
    id: 'yt-rey-leon-oficial',
    youtubeId: 'wiPAIPl4hHA',
    title: 'El Rey León (2019) — tráiler oficial español',
    movieTitle: 'El Rey León',
    year: 2019,
    genre: 'Aventuras',
    castellano: false
  },
  // ── Fantástico / seriados / anime ──
  {
    id: 'yt-harry-piedra',
    youtubeId: 'w8-VjWRbXcg',
    title: 'Harry Potter y la piedra filosofal — tráiler (remasterizado)',
    movieTitle: 'Harry Potter y la piedra filosofal',
    year: 2001,
    genre: 'Fantástico',
    castellano: false
  },
  {
    id: 'yt-harry-piedra-hd',
    youtubeId: 'ZdZvvUHK_Jk',
    title: 'Harry Potter y la piedra filosofal — tráiler HD',
    movieTitle: 'Harry Potter y la piedra filosofal',
    year: 2001,
    genre: 'Fantástico',
    castellano: false
  },
  {
    id: 'yt-harry-azkaban',
    youtubeId: 'wp2pa48tLos',
    title: 'Harry Potter y el prisionero de Azkaban — tráiler oficial',
    movieTitle: 'Harry Potter y el prisionero de Azkaban',
    year: 2004,
    genre: 'Fantástico',
    castellano: false
  },
  {
    id: 'yt-harry-azkaban-hd',
    youtubeId: 'cCC_mdE5rJk',
    title: 'Harry Potter y el prisionero de Azkaban — tráiler remasterizado',
    movieTitle: 'Harry Potter y el prisionero de Azkaban',
    year: 2004,
    genre: 'Fantástico',
    castellano: false
  },
  {
    id: 'yt-anillos-poder',
    youtubeId: 'KPiMdIY-6q4',
    title: 'El Señor de los Anillos: Los Anillos de Poder — tráiler castellano',
    movieTitle: 'El Señor de los Anillos: Los Anillos de Poder',
    year: 2022,
    genre: 'Fantástico',
    castellano: true
  },
  {
    id: 'yt-guillermo-tell',
    youtubeId: 'MqRdBglWkFU',
    title: 'Guillermo Tell — tráiler oficial español',
    movieTitle: 'Guillermo Tell',
    year: 2025,
    genre: 'Aventuras',
    castellano: false
  },
  {
    id: 'yt-one-piece-red',
    youtubeId: 'UuDG2N5sexI',
    title: 'One Piece Film Red — tráiler español',
    movieTitle: 'One Piece Film Red',
    year: 2022,
    genre: 'Anime',
    castellano: false
  },
  {
    id: 'yt-one-piece-red-2',
    youtubeId: '4LvT6z9Hq24',
    title: 'One Piece Film Red — tráiler (2022)',
    movieTitle: 'One Piece Film Red',
    year: 2022,
    genre: 'Anime',
    castellano: false
  },
  {
    id: 'yt-db-super-hero',
    youtubeId: 'uyP258pUZuk',
    title: 'Dragon Ball Super: Super Hero — tráiler final oficial',
    movieTitle: 'Dragon Ball Super: Super Hero',
    year: 2022,
    genre: 'Anime',
    castellano: false
  },
  {
    id: 'yt-db-super-hero-2',
    youtubeId: 'zlkNKYev_0Q',
    title: 'Dragon Ball Super: Super Hero — tráiler español',
    movieTitle: 'Dragon Ball Super: Super Hero',
    year: 2022,
    genre: 'Anime',
    castellano: false
  },
  // ── Estrenos / otros ──
  {
    id: 'yt-the-furious',
    youtubeId: 'cc6CcImnYSU',
    title: 'The Furious — tráiler español',
    movieTitle: 'The Furious',
    year: 2025,
    genre: 'Acción',
    castellano: false
  }
];
