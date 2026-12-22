export const demoTracks = [
  {
    title: "Para Elisa", artist: "Ludwig van Beethoven", year: "1810",
    titles: ["Für Elise", "Bagatela WoO 59"], artists: ["Beethoven"],
    beat: .21, notes: [[76,1],[75,1],[76,1],[75,1],[76,1],[71,1],[74,1],[72,1],[69,3],
      [60,1],[64,1],[69,1],[71,3],[64,1],[68,1],[71,1],[72,3]]
  },
  {
    title: "Quinta sinfonía", artist: "Ludwig van Beethoven", year: "1808",
    titles: ["Sinfonía n.º 5", "Sinfonía 5", "Quinta sinfonía de Beethoven"], artists: ["Beethoven"],
    beat: .19, notes: [[67,1],[67,1],[67,1],[63,6],[null,2],[65,1],[65,1],[65,1],[62,7],
      [null,2],[67,1],[67,1],[67,1],[63,6],[null,2],[65,1],[65,1],[65,1],[62,7]]
  },
  {
    title: "Himno a la alegría", artist: "Ludwig van Beethoven", year: "1824",
    titles: ["Oda a la alegría", "Ode to Joy", "Novena sinfonía", "Sinfonía 9", "Sinfonía n.º 9"], artists: ["Beethoven"],
    beat: .39, notes: [[66,1],[66,1],[67,1],[69,1],[69,1],[67,1],[66,1],[64,1],
      [62,1],[62,1],[64,1],[66,1],[66,1.5],[64,.5],[64,2],
      [66,1],[66,1],[67,1],[69,1],[69,1],[67,1],[66,1],[64,1],
      [62,1],[62,1],[64,1],[66,1],[64,1.5],[62,.5],[62,2]]
  },
  {
    title: "Pequeña serenata nocturna", artist: "Wolfgang Amadeus Mozart", year: "1787",
    titles: ["Eine kleine Nachtmusik", "Serenata nocturna"], artists: ["Mozart", "Wolfgang Mozart"],
    beat: .27, notes: [[67,2],[null,1],[62,1],[67,2],[null,1],[62,1],
      [67,1],[62,1],[67,1],[71,1],[74,2],[null,2],
      [72,2],[null,1],[69,1],[72,2],[null,1],[69,1],
      [72,1],[69,1],[66,1],[69,1],[62,2]]
  },
  {
    title: "En la gruta del rey de la montaña", artist: "Edvard Grieg", year: "1875",
    titles: ["En la cueva del rey de la montaña", "In the Hall of the Mountain King", "El rey de la montaña"], artists: ["Grieg"],
    beat: .24, notes: [[59,1],[61,1],[62,1],[64,1],[66,1],[62,1],[66,2],
      [65,1],[61,1],[65,2],[64,1],[60,1],[64,2],
      [59,1],[61,1],[62,1],[64,1],[66,1],[62,1],[66,1],[71,1],[69,1],[66,1],[62,1],[66,1],[69,2]]
  }
];

export function renderMelody({ beat, notes }) {
  const sampleRate = 16000;
  const samples = notes.map(([, beats]) => Math.round(beats * beat * sampleRate));
  const size = samples.reduce((sum, length) => sum + length, 0) * 2;
  const data = new DataView(new ArrayBuffer(44 + size));

  for (const [offset, label] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]]) {
    [...label].forEach((character, index) => data.setUint8(offset + index, character.charCodeAt(0)));
  }
  data.setUint32(4, 36 + size, true);
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, sampleRate, true);
  data.setUint32(28, sampleRate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  data.setUint32(40, size, true);

  let offset = 44;
  notes.forEach(([note], index) => {
    const length = samples[index];
    if (note === null) {
      offset += length * 2;
      return;
    }
    const frequency = 440 * 2 ** ((note - 69) / 12);
    for (let sample = 0; sample < length; sample++) {
      const time = sample / sampleRate;
      const phase = 2 * Math.PI * frequency * time;
      const envelope = Math.min(1, sample / 100, (length - sample) / 500) * Math.exp(-time * 2);
      const signal = Math.sin(phase) + .28 * Math.sin(phase * 2) + .12 * Math.sin(phase * 3);
      data.setInt16(offset, signal * envelope * 13000, true);
      offset += 2;
    }
  });

  return new Blob([data.buffer], { type: "audio/wav" });
}
