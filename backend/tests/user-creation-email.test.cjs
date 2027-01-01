const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const mobileValidation = require('../utils/mobile_validation');

const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function loadHandlers(file, names, dependencies) {
  const code = source(file).replace(/\r\n/g, '\n');
  const functions = names.map(name => {
    const start = code.indexOf('function ' + name + '(');
    const offset = code.slice(start - 6, start) === 'async ' ? start - 6 : start;
    assert.ok(start >= 0, name);
    return code.slice(offset, code.indexOf('\n}\n', start) + 2);
  });
  return vm.runInNewContext(functions.join('\n') + '\n({' + names.join(',') + '})', dependencies);
}

function response() {
  return {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

const owner = {
  email_id: 'owner@example.test', emp_name: 'Owner', mobile: '8123456790',
  created_by_role: 'siteadmin', createdByRole: 'siteadmin',
};

function request(role, bulk = false) {
  return Object.assign(new EventEmitter(), {
    user: { role, email_id: 'creator@example.test', company_identifier: 'DEMO' },
    body: bulk ? { users: [owner], unit_ids: ['U1'], role: 'user' } : { ...owner, unit_ids: ['U1'] },
  });
}

function fixtures({ existingUser = null, failMembership = false } = {}) {
  const events = [];
  const users = [];
  const errors = [];
  const client = {
    async query(sql, params) {
      if (sql.includes('FROM company_unit_master')) return { rows: [{ unit_id: 'U1' }] };
      if (sql.includes('INSERT INTO ifc_users')) {
        assert.match(sql, /created_by_role/);
        const auditor = sql.includes("'auditor'");
        assert.match(sql, auditor ? /FALSE, \$5, \$6/ : /FALSE, \$10, \$11/);
        const role = auditor ? 'auditor' : params[2];
        users.push({ createdByRole: params[auditor ? 5 : 10], role, loginEmailSent: false });
        events.push('insert');
        return { rows: [{ id: 1, email_id: params[0], role }] };
      }
      if (sql.includes('SELECT id FROM ifc_users')) return { rows: [] };
      if (sql.includes('INSERT INTO user_unit_memberships')) {
        events.push('membership');
        return { rows: [] };
      }
      events.push(sql);
      return { rows: [] };
    },
    release() {},
  };
  const membership = {
    async createMany() {
      if (failMembership) throw new Error('Membership insert failed');
      events.push('membership');
    },
    async findMany() { return []; },
  };
  const prisma = {
    ifcUser: {
      findMany: async () => existingUser ? [existingUser] : [],
      async create({ data }) {
        users.push(data);
        events.push('insert');
        return { id: 1, ...data };
      },
    },
    userUnitMembership: membership,
    async $transaction(callback) {
      events.push('BEGIN');
      const staged = [];
      try {
        const result = await callback({
          ifcUser: {
            findFirst: async () => existingUser,
            findUnique: async () => existingUser,
            findMany: async () => existingUser ? [existingUser] : [],
            async create({ data }) {
              staged.push(data);
              events.push('insert');
              return { id: 1, ...data };
            },
          },
          company: {
            findUnique: async () => ({ id: 1, companyIdentifier: 'DEMO' }),
            findFirst: async () => null,
            create: async ({ data }) => ({ id: 1, ...data }),
          },
          $queryRaw: async () => [],
          userUnitMembership: membership,
        });
        users.push(...staged);
        events.push('COMMIT');
        return result;
      } catch (error) {
        events.push('ROLLBACK');
        throw error;
      }
    },
  };
  return {
    events, users, errors,
    dependencies: {
      ...mobileValidation,
      console: { error: (...args) => errors.push(args), warn() {} },
      crypto: require('node:crypto'),
      getPasswordPepper() {},
      hashPassword: async () => 'hashed',
      encryptTempPassword: () => 'encrypted',
      sendUserCreationEmail: async () => { events.push('direct email'); },
      pool: { connect: async () => client },
      prisma,
      getCoordinatorMappedUnits: async () => [{ unit_id: 'U1' }],
      getUserMembershipUnitIds: async () => ['U0'],
      getUnitResponsibilityConfig: require('../utils/unit_responsibilities').getUnitResponsibilityConfig,
      utcTs: column => column,
    },
  };
}

function adminHandlers(dependencies) {
  return loadHandlers('controllers/company_admin/companyAdmin.js', [
    'normalizeEmail', 'isValidEmail', 'normalizeUnitIds', 'assertUnitsBelongToCompany',
    'createTempLoginUser', 'createRoleUser', 'createUser', 'createUsersBulk',
  ], dependencies);
}

function coordinatorHandlers(dependencies) {
  return loadHandlers('controllers/company_co/company_co.js', [
    'normalizeEmail', 'isValidEmail', 'normalizeSelectedUnitIds', 'createUser', 'createUsersBulk',
  ], dependencies);
}

test('coordinator-created privileged accounts are also queued with creator metadata', async () => {
  for (const [name, role] of [['createUnitCoordinator', 'company_co'], ['createUnitApprover', 'approver']]) {
    const { dependencies, users, events, errors } = fixtures();
    const handlers = loadHandlers('controllers/company_co/company_co.js', [
      'normalizeEmail', 'isValidEmail', 'getUnitMappingRoleConfig', 'createUnitMappedPrivilegedUser', name,
    ], dependencies);
    const res = response();
    await handlers[name](request('company_co'), res);
    assert.equal(res.code, 201, JSON.stringify(res.body));
    assert.equal(users[0].createdByRole, 'company_co');
    assert.equal(users[0].role, role);
    assert.equal(users[0].loginEmailSent, false);
    assert.ok(!events.includes('direct email'));
    assert.deepEqual(errors, []);
  }
});

test('site administrator account creation paths record the creator and schedule welcome emails', async () => {
  for (const name of ['createCompanyAdmin', 'createCompany', 'createAuditor']) {
    const { dependencies, users, events, errors } = fixtures();
    const handlers = loadHandlers('controllers/siteadmin/siteadmin.js', [
      'normalizeEmail', 'isValidEmail', 'generateCompanyIdentifier',
      'normalizeCompanyAdminEmails', 'normalizeCompanyAdminEntries', name,
    ], dependencies);
    const req = request('siteadmin');
    req.params = { company_identifier: 'DEMO' };
    Object.assign(req.body, {
      company_name: 'Demo Company', registered_email: 'company@example.test',
      registered_address: 'Demo address', unique_identification_number: '123',
      gst: 'GST', pan: 'PAN', number_of_corporate_offices: 1, number_of_factory_units: 1,
      company_admins: [owner],
    });
    const res = response();
    await handlers[name](req, res);
    assert.equal(res.code, 201, JSON.stringify(res.body));
    assert.equal(users.length, 1);
    assert.equal(users[0].createdByRole, 'siteadmin');
    assert.equal(users[0].role, name === 'createAuditor' ? 'auditor' : 'company_admin');
    assert.equal(users[0].loginEmailSent, false);
    assert.ok(!events.includes('direct email'));
    assert.deepEqual(errors, []);
  }
});

for (const [role, handlers] of [
  ['company_admin', adminHandlers],
  ['company_co', coordinatorHandlers],
]) {
  for (const bulk of [false, true]) {
    test(`${role} ${bulk ? 'bulk' : 'manual'} creation records the authenticated creator and queues email`, async () => {
      const { dependencies, users, events, errors } = fixtures();
      const res = response();
      await handlers(dependencies)[bulk ? 'createUsersBulk' : 'createUser'](request(role, bulk), res);
      assert.equal(res.code, 201, JSON.stringify(res.body));
      assert.equal(users.length, 1);
      assert.equal(users[0].createdByRole, role);
      assert.equal(users[0].loginEmailSent, false);
      assert.deepEqual(events, ['BEGIN', 'insert', 'membership', 'COMMIT']);
      assert.deepEqual(errors, []);
    });
  }
}

test('adding a unit to an existing Process Owner keeps the original creator and email state', async () => {
  const existingUser = { id: 1, emailId: owner.email_id, companyIdentifier: 'DEMO', role: 'user', createdByRole: 'company_admin' };
  const { dependencies, users, events } = fixtures({ existingUser });
  const req = request('company_co');
  req.body.confirm_existing_user_units = true;
  const res = response();
  await coordinatorHandlers(dependencies).createUser(req, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.loginEmailQueued, false);
  assert.deepEqual(users, []);
  assert.equal(existingUser.createdByRole, 'company_admin');
  assert.deepEqual(events, ['BEGIN', 'membership', 'COMMIT']);
});

test('coordinator bulk creation rolls back a new account if its membership fails', async () => {
  const { dependencies, users, events } = fixtures({ failMembership: true });
  const res = response();
  await coordinatorHandlers(dependencies).createUsersBulk(request('company_co', true), res);
  assert.equal(res.code, 500);
  assert.deepEqual(users, []);
  assert.deepEqual(events, ['BEGIN', 'insert', 'ROLLBACK']);
});

test('scheduled email delivery uses the stored creator role and retries a failed send', async () => {
  const rows = [
    { id: 1, created_by_role: 'company_admin' },
    { id: 2, created_by_role: 'company_co' },
    { id: 3, created_by_role: null },
  ].map(row => ({
    ...row, email_id: `owner${row.id}@example.test`, emp_name: 'Owner',
    role: 'user', company_name: 'Demo Company', temp_password_encrypted: 'encrypted',
    temp_login: true, login_email_sent: false,
  }));
  const sent = [];
  const client = {
    async query(sql, params) {
      if (sql.includes('FROM ifc_users u')) {
        assert.match(sql, /u.created_by_role/);
        return { rows: rows.filter(row => row.temp_login && !row.login_email_sent && row.temp_password_encrypted) };
      }
      const row = rows.find(row => row.id === params[0]);
      if (sql.includes('SET login_email_sent = TRUE')) {
        if (row.login_email_sent || !row.temp_password_encrypted) return { rowCount: 0 };
        row.login_email_sent = true;
      } else if (sql.includes('SET login_email_sent = FALSE')) {
        row.login_email_sent = false;
      } else if (sql.includes('SET temp_password_encrypted = NULL')) {
        row.temp_password_encrypted = null;
      } else {
        throw new Error('Unexpected query');
      }
      return { rowCount: 1 };
    },
    release() {},
  };
  const emailModule = { exports: {} };
  vm.runInNewContext(source('utils/login_email.js'), {
    module: emailModule, process,
    require(name) {
      if (name === './ifc_user_password') return { decryptIfcUserTempPassword: () => 'temporary' };
      if (name === './send_email') return {
        async sendEmail(to, subject, body) {
          sent.push({ to, subject, body });
          return to !== rows[1].email_id || sent.filter(email => email.to === to).length > 1;
        },
      };
      throw new Error('Unexpected module ' + name);
    },
  });
  const worker = { exports: {} };
  vm.runInNewContext(source('scripts/login_email_sender.js'), {
    module: worker,
    console: { warn() {}, error(error) { assert.fail(String(error)); } },
    require(name) {
      if (name.endsWith('/logger')) return { devLog() {} };
      if (name.endsWith('/db')) return { pool: { connect: async () => client } };
      if (name.endsWith('/login_email')) return emailModule.exports;
      throw new Error('Unexpected module ' + name);
    },
  });
  await worker.exports.runPendingLoginEmails();
  assert.match(sent[0].body, /I am Company Admin at Demo Company organization\./);
  assert.match(sent[1].body, /I am Company Coordinator at Demo Company organization\./);
  assert.match(sent[2].body, /Welcome to the IFC portal for Demo Company\./);
  assert.equal(rows[1].login_email_sent, false);
  assert.equal(rows[1].temp_password_encrypted, 'encrypted');
  await worker.exports.runPendingLoginEmails();
  assert.equal(sent.length, 4);
  assert.equal(sent[1].body, sent[3].body);
  assert.ok(rows.every(row => row.login_email_sent && row.temp_password_encrypted === null));
  await worker.exports.runPendingLoginEmails();
  assert.equal(sent.length, 4);
});
