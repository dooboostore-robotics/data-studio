// English in the source, Korean from the table: ?lang=ko|en, else the language of the browser.
import { url } from './url.ts';

const ko: Record<string, string> = {
  'Recordings': '녹화', 'Export': '내보내기', 'Play': '재생', 'Pause': '멈춤', 'Previous piece': '앞 토막', 'Next piece': '다음 토막', 'Speed': '빠르기', 'Time': '시각',
  'The recording is not changed. Cuts are saved next to it.': '원본은 고치지 않는다. 자른 자리는 옆에 저장된다.',
  'Cut here': '나누기', 'Start here': '시작 여기로', 'End here': '끝 여기로', 'Trim standing still': '정지한 앞뒤 다듬기', 'Drop': '버리기', 'Undo': '되돌리기', 'Redo': '다시',
  'Closer': '크게', 'Wider': '작게', 'Piece {0}': '토막 {0}', 'No piece here': '이 자리에는 토막이 없다', 'Success': '성공', 'Failure': '실패', 'Not seen': '안 봄',
  'Task': '작업 글', 'e.g. pick up the can': '예: 캔을 집는다', 'Edit': '편집', 'Start': '시작', 'End': '끝', 'Length': '길이', '{0} s': '{0} 초', 'Cut by': '자른 까닭',
  'gripper': '그리퍼를 닫고 연 때', 'person': '사람', 'whole': '녹화 전체',
  'Pieces': '토막', 'episodes': '에피소드', 'Camera': '카메라', 'Joints': '관절', 'Gripper': '그리퍼', 'Wheels': '바퀴', 'dashed = command': '점선 = 명령',
  'measured': '잰 값', 'command': '명령', 'forward': '앞으로', 'turn': '돌기',
  '{0} pieces, {1} seen': '토막 {0} · 본 것 {1}', 'not cut': '안 자름', 'No recordings (*.mcap) in the folder.': '폴더에 녹화 (*.mcap) 가 없다.',
  'Opening the recording …': '녹화를 여는 중 …', 'Choose a recording.': '녹화를 고른다.', 'Saved': '저장됨', 'Saving …': '저장하는 중 …', 'Not saved: {0}': '저장 안 됨: {0}',
  'Changed in another window: showing that version.': '다른 창에서 바뀌었다: 그쪽 것을 보인다.',
  'Imitation learning (LeRobot v3.0)': '모방 학습 (LeRobot v3.0)',
  'Object detection data is exported from the labeler: data-studio label': '물체 검출 데이터는 라벨 화면에서 내보낸다: data-studio label',
  'Name': '이름', 'Cameras': '카메라', 'Picture size': '사진 크기', 'Pictures per second': '1 초에 몇 장', 'Task for pieces without one': '글이 없는 토막의 작업 글',
  'Also failures': '실패도 넣기', 'Also pieces nobody has seen': '사람이 안 본 토막도 넣기', 'Actions are the commands that were sent.': '행동은 보낸 명령이다.',
  '{0} pieces from {1} recordings: {2}': '녹화 {1} 개에서 토막 {0} 개: {2}', 'Close': '닫기', 'Exporting …': '내보내는 중 …', 'Done: {0}': '끝: {0}',
  'Exports are off: start data-studio with --lerobot-python': '내보낼 수 없다: data-studio 를 --lerobot-python 과 함께 켠다',
  'All recordings': '모든 녹화', 'This recording': '이 녹화만',
  'no episode was seen by a person and marked as success': '사람이 보고 성공이라 한 토막이 없다',
  'srf bag info listed no topics': '녹화에서 토픽을 못 읽었다',
  'less than 20 GB left on the disk: nothing is exported': '디스크에 20 GB 도 안 남았다: 내보내지 않는다',
  'less than 20 GB left on the disk: no more pictures are unpacked': '디스크에 20 GB 도 안 남았다: 사진을 더 풀지 않는다',
};

export const korean = (url.get('lang') || navigator.language).startsWith('ko');
document.documentElement.lang = korean ? 'ko' : 'en';

export function tr(text: string, ...values: (string | number)[]): string {
  return ((korean && ko[text]) || text).replace(/\{(\d)\}/g, (_, i) => String(values[i]));
}

/** 0:07.3 · 1:02:07 */
export function clock(seconds: number, digits = 1): string {
  const unit = 10 ** digits, all = Math.round(Math.max(0, seconds) * unit), whole = Math.floor(all / unit);
  const minutes = Math.floor(whole / 60), two = (n: number) => String(n).padStart(2, '0');
  const head = minutes >= 60 ? `${Math.floor(minutes / 60)}:${two(minutes % 60)}` : String(minutes);
  return `${head}:${two(whole % 60)}${digits ? '.' + String(all % unit).padStart(digits, '0') : ''}`;
}
