import test from 'node:test';
import assert from 'node:assert/strict';
import {passportMode} from '../mcp/passport-mode.mjs';

test('creating a passport takes precedence over the default lookup',()=>{
 for(const user_request of ['Составь паспорт','построй паспорт и модель','Построить именно паспорт и модель',
 'Сделай 3D-модель и паспорт','Составить паспорт по данному чертежу','подготовь новый паспорт',
 'Создай паспорт','Паспорт и модель','Сначала собери паспорт, затем строй','построй модель, но не используй готовый паспорт',
 'Создай по чертежу паспорт','паспорт с нуля','Сформируй паспорт','построй без базы','make a passport and build']){
  assert.equal(passportMode({user_request,passport_mode:'auto'}),'fresh',user_request);
 }
 assert.equal(passportMode({passport_mode:'fresh'}),'fresh');
 assert.throws(()=>passportMode({passport_mode:'other'}));
});
test('ordinary construction and reading existing packages keep lookup',()=>{
 for(const user_request of [undefined,'Построй модель по чертежу','Построй по готовому паспорту','Покажи паспорт',
 'Если есть паспорт, построй деталь по нему','Сделай модель по чертежу, если есть готовый паспорт',
 'Не составляй паспорт, построй деталь по готовому','Построй модель, паспорт уже есть','используй паспорт из библиотеки']){
  assert.equal(passportMode({user_request}),'auto',user_request);
 }
});
