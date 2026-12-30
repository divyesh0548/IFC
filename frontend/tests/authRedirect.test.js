import assert from 'node:assert/strict'
import test from 'node:test'
import { afterLogin, authPath, returnTarget } from '../src/utils/authRedirect.js'

const url = path => new URL(path, 'https://portal.example')
const racm = '/user/form/ABC123?section=files%20and%20notes#evidence'

test('an email link survives login, password recovery and a mandatory password change', () => {
  const login = url(authPath('/login', returnTarget(url(racm))))
  const target = login.searchParams.get('redirect')
  assert.equal(afterLogin('user', target), racm)

  const recovery = url(authPath('/forgot-password', target, 'owner+1@example.com'))
  assert.equal(recovery.searchParams.get('email'), 'owner+1@example.com')
  const change = url(afterLogin('user', recovery.searchParams.get('redirect'), true))
  assert.equal(change.pathname, '/update-password')
  assert.equal(afterLogin('user', returnTarget(change)), racm)
})

test('session expiry on the password page keeps the original destination without nesting redirects', () => {
  const change = url(afterLogin('user', racm, true))
  const login = url(authPath('/login', returnTarget(change)))
  assert.equal(login.searchParams.get('redirect'), racm)
  assert.equal(afterLogin('user', null, true), '/update-password')
})

test('each role returns to its own workspace only', () => {
  assert.equal(afterLogin('approver', racm), '/approver/home')
  assert.equal(afterLogin('approver', '/approver/form/ABC123'), '/approver/form/ABC123')
  assert.equal(afterLogin('company_co', '/company-co/form/ABC123'), '/company-co/form/ABC123')
  assert.equal(afterLogin('user', '/approver/form/ABC123', true), '/update-password')
})

test('missing, external, malformed and recursive destinations fall back to home', () => {
  for (const path of [null, '', 'https://example.org', '//example.org', '/login', '/update-password',
    '/user/../login', '/user/%2e%2e/login', '/user/form/%2F', '/user/form/%', '/user2/home']) {
    assert.equal(afterLogin('user', path), '/user/home', path)
  }
})
