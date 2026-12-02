// The fake people of the QA fixture — shared by gen.mjs (the PDFs) and seed.mjs (the patients).
// Bulk: 40 × 40 names, none sharing a first or last name with a scenario person.
const FIRST_B = ['Amira', 'Karim', 'Fatma', 'Ines', 'Walid', 'Rania', 'Mehdi', 'Salma', 'Youssef', 'Sarra', 'Mariem', 'Bilel',
  'Hiba', 'Omar', 'Ghassen', 'Emna', 'Yasmine', 'Fares', 'Khadija', 'Slim', 'Aziz', 'Lina', 'Rim', 'Houda', 'Hamza', 'Nadia',
  'Jalel', 'Chokri', 'Lotfi', 'Imen', 'Marwen', 'Ons', 'Sofiene', 'Afef', 'Habib', 'Kaouther', 'Nabil', 'Raouf', 'Faten', 'Adel']
const LAST_B = ['Akrout', 'Baklouti', 'Chaari', 'Dammak', 'Elloumi', 'Frikha', 'Ghorbel', 'Hentati', 'Jallouli', 'Kallel', 'Loukil',
  'Mhiri', 'Neji', 'Ouali', 'Rouissi', 'Sellami', 'Taktak', 'Abdelmoula', 'Charrada', 'Derbel', 'Fendri', 'Gargouri', 'Jarraya',
  'Karoui', 'Lajmi', 'Mnif', 'Siala', 'Belhadj', 'Boughanmi', 'Cherif', 'Dahmani', 'Essid', 'Feki', 'Gafsi', 'Hachicha', 'Jemli',
  'Kchaou', 'Louati', 'Mekki', 'Nefzi']

const SCENARIO = {
  1001: ['Riadh', 'Zaouali'], 1002: ['Sihem', 'Kooli'], 1003: ['Firas', 'Bchir'], 1004: ['Olfa', 'Tebourbi'],
  1005: ['Nizar', 'Sghaier'], 1006: ['Dorra', 'Mathlouthi'], 1007: ['Anis', 'Hajji'], 1008: ['Hédi', 'Bouaziz'],
  1009: ['Wafa', 'Laroussi'], 1010: ['Moez', 'Mestiri'], 1011: ['Mohamed', 'Ben Salah', { noBirth: true, shared: true }],
  1012: ['Mohamed', 'Ben Salah', { noBirth: true, shared: true }], 1013: ['Nour', 'Jlassi'], 1014: ['Kais', 'Mzoughi'],
  1015: ['Zied', 'Kharrat'], 1016: ['Asma', 'Bougatef'], 1017: ['Tarek', 'Marzouki'], 1018: ['Sami', 'Ben Ali'],
  1019: ['Hela', 'Mansour'], 1020: ['Ali', 'Gharbi'], 1022: ['Amel', 'Trabelsi', { noBirth: true, shared: true }],
  1023: ['Amel', 'Trabelsi', { noBirth: true, shared: true }],
}
export const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
export const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
export const dd = (n) => String(n).padStart(2, '0')

export function person(n) {
  const [first, last, opts = {}] = SCENARIO[n] ?? [FIRST_B[n % 40], LAST_B[(n + Math.floor(n / 40)) % 40]]
  const birth = opts.noBirth ? null : new Date(Date.UTC(1950 + ((n * 7) % 55), (n * 5) % 12, 1 + ((n * 3) % 27)))
  const opened = new Date(Date.UTC(2014 + (n % 9), (n * 2) % 12, 2 + ((n * 5) % 26)))
  return { n, first, last, birth, opened, shared: !!opts.shared, numero: `${n}/${opened.getUTCFullYear()}`, file: `${n}-${first} ${last}.pdf` }
}

