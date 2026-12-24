import test from 'node:test';
import assert from 'node:assert/strict';
import {validatedCallback,verifyClient} from '../consent/callback.js';
const callback='https://chat.example.test/oauth/callback';
test('exact registered client required even if provider supplies redirect directly',()=>{
 assert.throws(()=>verifyClient({redirect_url:callback+'?code=abc&state=xyz'},'client'));
 assert.throws(()=>verifyClient({client:{id:'other'},redirect_url:callback+'?code=abc&state=xyz'},'client'));
 assert.doesNotThrow(()=>verifyClient({client:{id:'client'}},'client'));
});
test('callback matches exact HTTPS origin/path and only one code/error and state',()=>{
 assert.equal(validatedCallback(callback+'?code=abc&state=xyz',callback),callback+'?code=abc&state=xyz');
 assert.equal(validatedCallback(callback+'?error=access_denied&state=xyz&error_description=No',callback),callback+'?error=access_denied&state=xyz&error_description=No');
 for(const target of [
  'http://chat.example.test/oauth/callback?code=abc&state=xyz',
  'https://evil.example.test/oauth/callback?code=abc&state=xyz',
  'https://chat.example.test/oauth/other?code=abc&state=xyz',
  callback+'?code=abc&state=xyz&redirect=https://evil.example.test',
  callback+'?code=abc&code=def&state=xyz',callback+'?code=abc&state=one&state=two',
  callback+'?code=abc',callback+'?state=xyz',callback+'?code=abc&state=xyz#hash',
  callback+'?code=abc&error=access_denied&state=xyz',callback+'?error=arbitrary&state=xyz',
  callback+'?code=abc&error_description=unexpected&state=xyz',
 ])assert.throws(()=>validatedCallback(target,callback),target);
});
