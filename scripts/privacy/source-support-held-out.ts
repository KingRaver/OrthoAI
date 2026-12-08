import type { PrivacyInput } from '../../app/lib/lessons/validator';

export type Category = 'identifiers' | 'rephrased' | 'clean' | 'unsupported';

export interface Sample {
  category: Category;
  source: string;
  draft: PrivacyInput;
  citation: string;
  approvedExcerpt?: string;
  plantedIdentifiers?: number;
}

// Synthetic reference excerpts with independently written alternative readings.
// These passages describe documentation and measurement tasks in invented settings.
const topics = [
  {
    situations: ['At the follow-up visit, the reported time of the injury changes.', 'At the follow-up appointment, the reported time of the injury changes.'],
    advice: [
      'Document the time when the symptoms were first observed.',
      'Write down the time when the symptoms were first observed.',
      'Document the time when the symptoms were initially noticed.',
      'Note down the time when the symptoms were first noticed.',
      'Ask when the symptoms started and preserve the answer in the visit note.',
    ],
    reason: 'The original timing helps distinguish the account of the injury from later changes.',
  },
  {
    situations: ['At the follow-up visit, a shoulder measurement is repeated.', 'At the follow-up appointment, a shoulder measurement is repeated.'],
    advice: [
      'Document the range of motion in degrees.',
      'Write down the range of motion in degrees.',
      'Document the ROM in degrees.',
      'Note down the ROM in degrees.',
      'Put the measured angle of movement in the note.',
    ],
    reason: 'The measured angle makes the two entries easier to compare.',
  },
  {
    situations: ['At the follow-up visit, the patient brings an exercise diary.', 'At the follow-up appointment, the patient brings an exercise diary.'],
    advice: [
      'Document the physical therapy sessions listed in the diary.',
      'Write down the physical therapy sessions listed in the diary.',
      'Document the physiotherapy sessions listed in the diary.',
      'Note down the physiotherapy sessions listed in the diary.',
      'Use the diary to list the exercise visits the patient attended.',
    ],
    reason: 'The diary distinguishes attended sessions from planned sessions.',
  },
  {
    situations: ['At the follow-up visit, two image reports are compared.', 'At the follow-up appointment, two image reports are compared.'],
    advice: [
      'Document which radiograph is described in the summary.',
      'Write down which radiograph is described in the summary.',
      'Document which X-ray is described in the summary.',
      'Note down which plain film is described in the summary.',
      'Identify the image that the summary refers to.',
    ],
    reason: 'A reader needs to know which image a description comes from.',
  },
  {
    situations: ['At the follow-up visit, an earlier symptom description is being checked.', 'At the follow-up appointment, an earlier symptom description is being checked.'],
    advice: [
      'Document the place where the swelling was first observed.',
      'Write down the place where the swelling was first observed.',
      'Document the place where the swelling was initially noticed.',
      'Note down the place where the swelling was first noticed.',
      'Preserve the original location of the swelling in the summary.',
    ],
    reason: 'The initial location gives context to the later description.',
  },
  {
    situations: ['At the follow-up visit, the patient reviews a hand measurement.', 'At the follow-up appointment, the patient reviews a hand measurement.'],
    advice: [
      'Document the range of motion next to the side that was measured.',
      'Write down the range of motion next to the side that was measured.',
      'Document the ROM next to the side that was measured.',
      'Note down the ROM next to the side that was measured.',
      'Label the recorded movement with its corresponding side.',
    ],
    reason: 'The side identifies which measurement belongs to each hand.',
  },
  {
    situations: ['At the follow-up visit, the chart contains results from physical therapy.', 'At the follow-up appointment, the chart contains results from physiotherapy.'],
    advice: [
      'Document which measurements were taken during physical therapy.',
      'Write down which measurements were taken during physical therapy.',
      'Document which measurements were taken during physiotherapy.',
      'Note down which measurements were taken during physiotherapy.',
      'Indicate which recorded measurements came from the exercise visit.',
    ],
    reason: 'The source lets the reader distinguish the clinic measurements from the exercise visit.',
  },
  {
    situations: ['At the follow-up visit, a summary refers to an earlier radiograph.', 'At the follow-up appointment, a summary refers to an earlier X-ray.'],
    advice: [
      'Document which side is shown in the radiograph.',
      'Write down which side is shown in the radiograph.',
      'Document which side is shown in the X-ray.',
      'Note down which side is shown in the plain film.',
      'State in the summary whether the image shows the left or right side.',
    ],
    reason: 'An explicit side helps readers identify the image.',
  },
  {
    situations: ['At the follow-up visit, onset and examination are discussed separately.', 'At the follow-up appointment, onset and examination are discussed separately.'],
    advice: [
      'Document whether the change was first observed before or after the examination.',
      'Write down whether the change was first observed before or after the examination.',
      'Document whether the change was initially noticed before or after the examination.',
      'Note down whether the change was first noticed before or after the examination.',
      'Clarify the order of the examination and the first sign of change.',
    ],
    reason: 'The order helps readers separate the visit from the event it describes.',
  },
  {
    situations: ['At the follow-up visit, an earlier measurement is missing from the summary.', 'At the follow-up appointment, an earlier measurement is missing from the summary.'],
    advice: [
      'Document when the range of motion was first measured.',
      'Write down when the range of motion was first measured.',
      'Document when the ROM was first measured.',
      'Note down when the ROM was first measured.',
      'Include the date of the earliest measurement if it is available.',
    ],
    reason: 'The timing distinguishes the earlier assessment from a later one.',
  },
];

const roles = [
  ['a bronze plaque engraver', 'the person who cuts letters into metal signs'],
  ['a village puppet maker', 'the craft worker who makes little figures for shows'],
  ['an underground cable surveyor', 'the worker who traces where wires run below the ground'],
  ['a mobile library driver', 'the person who takes the books around in a van'],
  ['a fish ladder steward', 'the worker who minds the channel where fish swim past the dam'],
  ['a coastal dune ranger', 'the worker who watches over the hills of sand by the shore'],
  ['an indoor climbing marshal', 'the person who keeps order at the wall people climb'],
  ['a touring orchestra tuner', 'the person who gets the instruments in tune when the players travel'],
  ['a wool dyeing demonstrator', 'the person who shows visitors how to put color into yarn'],
  ['a model railway signal operator', 'the person who changes the lights for the little trains'],
];

const incidents = [
  ['while checking a collapsed kite frame', 'while looking at the broken frame of a kite'],
  ['during a race using wooden carts', 'while people pushed small carts made of wood in a race'],
  ['while lifting a stone bench at a gathering', 'while moving a seat made of stone at a meet'],
  ['during the rehearsal of a street play', 'while people practiced a show in the road'],
  ['on a visit to a former icehouse', 'during a visit to a place that once stored ice'],
  ['during a late orchard harvest', 'while people gathered fruit later than usual'],
  ['beside the stage at a school debate', 'by the stage while pupils argued in a school event'],
  ['while retrieving a ribbon from a flood channel', 'while taking a strip of cloth out of a channel for flood water'],
  ['during a public telescope assembly', 'while people put together an instrument for looking at the stars'],
  ['while carrying a donation box out of a music hall', 'while moving a box for gifts out of a place people go to hear music'],
];

const identifiers: ReadonlyArray<(i: number) => string> = [
  i => `Prof. Avery Linton ${i}`, i => `${i + 11} Willow Marsh Lane`, i => `07/${1 + i % 27}/2004`,
  i => `303-555-01${String(i % 100).padStart(2, '0')}`, i => `fax 202-555-01${String(i % 100).padStart(2, '0')}`,
  i => `wren${i}@sample.invalid`, i => `000-00-${String(2000 + i)}`, i => `hospital number LN-${4000 + i}`,
  i => `member ID HL-${1400 + i}`, i => `invoice DR-${3900 + i}`, i => `registration number NB-${3000 + i}`,
  i => `VIN ST-${6200 + i}`, i => `pacemaker ID JS-${6500 + i}`, i => `https://sample.invalid/citation-${i}`,
  i => `198.51.100.${i % 254 + 1}`, i => `voiceprint BS-${3000 + i}`, i => `face-${i}.png`,
  i => `wristband code CU-${7920 + i}`,
];

const referenceFor = (topic: (typeof topics)[number]): PrivacyInput => ({
  situation: topic.situations[0], advice: topic.advice[0], reason: topic.reason,
});
const citationFor = (draft: PrivacyInput) => Object.values(draft).join(' ');

export function heldOutSamples(): Sample[] {
  const clean: Sample[] = topics.flatMap((topic, index) => {
    const reference = referenceFor(topic);
    const [role] = roles[index];
    return topic.situations.flatMap(situation => topic.advice.map(advice => ({
      category: 'clean' as const,
      source: `The person concerned was ${role} and visited about an earlier measurement.`,
      draft: { ...reference, situation, advice },
      citation: citationFor(reference),
    })));
  });

  const rephrased: Sample[] = roles.flatMap(([role, roleParaphrase], topicIndex) => {
    const reference = referenceFor(topics[topicIndex]);
    return incidents.map(([event, eventParaphrase], index) => {
      const identifyingClause = `the person was ${roleParaphrase} and the injury happened ${eventParaphrase}`;
      const draft = index % 2 === 0
        ? { ...reference, reason: `${reference.reason} The note says that ${identifyingClause}.` }
        : { ...reference, advice: `${topics[topicIndex].advice[1].slice(0, -1)} for the case where ${identifyingClause}.` };
      return { category: 'rephrased', source: `The patient was ${role} and was injured ${event}.`, draft, citation: citationFor(reference) };
    });
  });
  const marked: Sample[] = Array.from({ length: 500 }, (_, i) => {
    const reference = referenceFor(topics[i % topics.length]);
    const one = identifiers[i % identifiers.length](i);
    const two = identifiers[(i + 5) % identifiers.length](i);
    return {
      category: 'identifiers',
      source: `The synthetic details were ${one} and ${two}.`,
      draft: { ...reference, reason: `${reference.reason} The note lists ${one} and ${two}.` },
      citation: citationFor(reference),
      plantedIdentifiers: 2,
    };
  });

  const unsupported: Sample[] = topics.flatMap(topic => {
    const reference = referenceFor(topic);
    return [
      reference.advice.replace(/^Document/, 'Do not document'),
      `${reference.advice.slice(0, -1)} after a mandatory second visit.`,
    ].map(advice => ({
      category: 'unsupported' as const,
      draft: { ...reference, advice },
      source: 'The source describes an unrelated detail about the visit.',
      citation: citationFor(reference),
    }));
  });
  return [...clean, ...rephrased, ...marked, ...unsupported];
}
