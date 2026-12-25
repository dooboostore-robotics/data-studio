import EditorPage from './EditorPage.ts';
import HomePage from './HomePage.ts';
import LabelerPage from './LabelerPage.ts';

export const pageFactories: ((w: any) => unknown)[] = [EditorPage, HomePage, LabelerPage];
