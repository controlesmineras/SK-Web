'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {shouldPackage}=require('../scripts/package-windows.cjs');

test('portable contains only the explicit application source and approved optional laboratory config',()=>{
  for(const name of ['','/package.json','/main.cjs','/preload.cjs','/lib/api.cjs','/lib/data.cjs','/lib/history.cjs','/renderer/index.html','/renderer/assets/sk-web.png','/renderer/assets/sk-web.ico','/lab-config.json'])
    assert.equal(shouldPackage(name),true,name);
  for(const name of ['/config.json','/snapshot.json','/sync-config.js','/private-notes.md','/payroll.json','/renderer/private.csv','/lib/private.key','/tests/session.test.cjs','/node_modules/electron/index.js','/dist/archive.zip','/.env','/renderer/assets/private.png'])
    assert.equal(shouldPackage(name),false,name);
  assert.equal(shouldPackage('\\renderer\\app.js'),true);
});
