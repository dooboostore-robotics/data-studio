import PickList from '@dooboostore/simple-web-component-library/PickList';
import TimeLine from '@dooboostore/simple-web-component-library/TimeLine';
import BoxList from './BoxList.ts';
import CameraView from './CameraView.ts';
import DatasetWindow from './DatasetWindow.ts';
import ExportWindow from './ExportWindow.ts';
import FrameList from './FrameList.ts';
import ImportWindow from './ImportWindow.ts';
import LabelCanvas from './LabelCanvas.ts';
import LabelSettings from './LabelSettings.ts';
import LanguageSelect from './LanguageSelect.ts';
import PiecePanel from './PiecePanel.ts';
import PopupMenu from './PopupMenu.ts';
import SideHandle from './SideHandle.ts';

export const componentFactories: ((w: any) => unknown)[] = [PickList, TimeLine, BoxList, CameraView, DatasetWindow, ExportWindow, FrameList, ImportWindow, LabelCanvas, LabelSettings, LanguageSelect, PiecePanel, PopupMenu, SideHandle];
