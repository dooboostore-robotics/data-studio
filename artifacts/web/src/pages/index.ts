import EditorPage from './EditorPage.ts';
import LabelerPage from './LabelerPage.ts';

export const pageFactories: ((w: any) => unknown)[] = [EditorPage, LabelerPage];
