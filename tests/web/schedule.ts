// The parts of the library that the editor uses, without data-studio: a day of a person, written as child tags
import 'reflect-metadata';
import definePickList from '@dooboostore/simple-web-component-library/PickList';
import defineTimeLine, { type TimeLine } from '@dooboostore/simple-web-component-library/TimeLine';

defineTimeLine(window);
definePickList(window);
document.body.innerHTML = `
  <time-line min="0" max="1440" step="15" value="540">
    <time-track id="work" label="Work"></time-track>
    <time-track id="home" label="Home" height="60"></time-track>
    <time-span id="meeting" track="work" start="600" end="660" label="Meeting" state="fixed-date"></time-span>
    <time-span id="lunch" track="home" start="720" end="780" label="Lunch"></time-span>
    <time-span id="night" track="home" start="0" end="420" label="Sleep" fixed></time-span>
  </time-line>`;
const line = document.querySelector<TimeLine>('time-line')!;
line.tickSteps = [15, 30, 60, 180, 360];
line.formatTick = (minutes) => `${Math.floor(minutes / 60)}:${String(Math.round(minutes % 60)).padStart(2, '0')}`;
line.states = { 'fixed-date': { label: 'cannot move', color: '#fca5a5' } };
line.canChange = ({ id }) => id !== 'meeting';
const said: unknown[] = [];
for (const type of ['input', 'change', 'span-select', 'span-change']) line.addEventListener(type, (e) => said.push([type, (e as CustomEvent).detail]));
line.addEventListener('span-change', (e) => {
  const { id, start, end } = (e as CustomEvent).detail;
  for (const [name, value] of [['start', start], ['end', end]]) document.getElementById(id)!.setAttribute(name, String(value));
});
Object.assign(window, { said });
