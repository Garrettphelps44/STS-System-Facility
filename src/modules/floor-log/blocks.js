// Floor Log's blocks. Every one uses the same exercise card; only the fields
// and whether it opens as one line differ.
import { EXNAMES } from '../build-program/engine/workload'
import { PICKER_NAMES } from '../build-program/engine/pickerNames'
import { SECTION_BASE, rangeBase } from './floorEngine'

const WARM = ['reps', 'time_sec', 'weight', 'tempo']
const WORK = ['reps', 'time_sec', 'distance', 'weight', 'tempo']

export const BLOCKS = [
  { key: 'warmup', title: 'Warm-Up', base: SECTION_BASE.warmup, names: PICKER_NAMES.warmup, fields: WARM, compact: true },
  { key: 'coord', title: 'Coordination', base: SECTION_BASE.coord, names: PICKER_NAMES.coord, fields: WARM, compact: true },
  { key: 'lift', title: 'Lift', base: 0, names: EXNAMES, fields: ['weight', 'reps', 'tempo'] },
  { key: 'speed', title: 'Speed/Agility', base: SECTION_BASE.cond, names: PICKER_NAMES.cond, fields: WORK },
  { key: 'finisher', title: 'Finisher', base: SECTION_BASE.finisher, names: PICKER_NAMES.finisher, fields: WORK, compact: true },
]

export const blockOf = (exerciseIndex) => BLOCKS.find((b) => b.base === rangeBase(exerciseIndex))

export const DISTANCE_UNITS = ['yd', 'm', 'ft', 'mi', 'km']
