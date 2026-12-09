import { config, getPlanSelection } from '../config.js';
import { buildMockState } from './mockData.js';

let tick = 0;
export const mockState = () => buildMockState(config, ++tick, getPlanSelection());
