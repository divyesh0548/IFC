const crypto = require('crypto');
const { pool } = require('../../utils/db');
const { prisma } = require('../../lib/prisma');
const { hashPassword, getPasswordPepper } = require('../../utils/password');
const { encryptTempPassword, sendUserCreationEmail } = require('../../utils/login_email');
const { createBusinessProcessMasterEntry } = require('../../utils/business_process_master');
const {
  getMobileValidationError,
  normalizeMobileDigits,
} = require('../../utils/mobile_validation');
const {
  utcTs,
  createdAtUtcSql,
} = require('../../utils/sqlUtcTimestamps');
const { deleteFileFromS3 } = require('../../utils/s3Upload');
const { collectRacmS3DocumentKeys } = require('../../utils/racm_documents');
const {
  isCompanyDeleteEnabled,
  deleteCompanyAndRelatedRows,
} = require('../../utils/company_delete');

// Helper function to generate company identifier
function generateCompanyIdentifier(companyName) {
  // Take first 6 characters of company name (uppercase, remove spaces/special chars)
  const namePart = companyName
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .substring(0, 6)
    .padEnd(6, 'X'); // Pad with X if less than 6 chars

  // Generate 4 random alphanumeric characters (numbers and uppercase letters)
  const randomPart = crypto.randomBytes(2).toString('hex').toUpperCase().substring(0, 4);

  // Combine to make 10 characters total
  return (namePart + randomPart).substring(0, 10);
}

function generateUnitIdentifier(unitName) {
  const namePart = String(unitName || 'UNIT')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .substring(0, 6)
    .padEnd(6, 'X');

  const randomPart = crypto.randomBytes(2).toString('hex').toUpperCase().substring(0, 4);

  return (namePart + randomPart).substring(0, 10);
}

function normalizeCoordinatorUnitIndexes(coordinatorUnitIndexes, unitCount) {
  if (!Array.isArray(coordinatorUnitIndexes)) {
    return [];
  }

  return [...new Set(
    coordinatorUnitIndexes
      .map((index) => Number(index))
      .filter((index) => Number.isInteger(index) && index >= 0 && index < unitCount)
  )];
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}

function normalizeCompanyAdminEmails(companyAdminEmails, fallbackEmail) {
  const rawEmails = Array.isArray(companyAdminEmails) && companyAdminEmails.length > 0
    ? companyAdminEmails
    : [fallbackEmail];

  return [...new Set(
    rawEmails
      .map((email) => normalizeEmail(email))
      .filter(Boolean)
  )];
}

function normalizeCompanyAdminEntries(companyAdminEntries, companyAdminEmails, fallbackEmail) {
  const rawEntries = Array.isArray(companyAdminEntries) && companyAdminEntries.length > 0
    ? companyAdminEntries
    : normalizeCompanyAdminEmails(companyAdminEmails, fallbackEmail).map((emailId) => ({ email_id: emailId }));

  const normalizedEntries = rawEntries
    .map((entry) => {
      if (typeof entry === 'string') {
        return {
          email_id: normalizeEmail(entry),
          mobile: null,
        };
      }

      return {
        email_id: normalizeEmail(entry?.email_id),
        mobile: normalizeMobileDigits(entry?.mobile) || null,
      };
    })
    .filter((entry) => entry.email_id);

  const entriesByEmail = new Map();
  normalizedEntries.forEach((entry) => {
    if (!entriesByEmail.has(entry.email_id)) {
      entriesByEmail.set(entry.email_id, entry);
    }
  });

  return Array.from(entriesByEmail.values());
}

// Get all companies API endpoint
async function getCompanies(req, res) {
  try {
    const query = `
      SELECT
        c.*,
        ${createdAtUtcSql('c.created_at')},
        (
          SELECT COUNT(*)::int
          FROM company_unit_master cum
          WHERE cum.company_identifier = c.company_identifier
        ) AS total_units,
        (
          SELECT COUNT(*)::int
          FROM ifc_users u
          WHERE u.company_identifier = c.company_identifier
            AND LOWER(TRIM(COALESCE(u.role, ''))) = 'company_admin'
        ) AS total_company_admins
      FROM companies c
      ORDER BY c.created_at DESC NULLS LAST, c.id DESC
    `;
    const result = await pool.query(query);

    res.status(200).json({
      success: true,
      message: 'Companies retrieved successfully',
      data: result.rows,
      count: result.rows.length
    });
  } catch (error) {
    console.error('Error fetching companies:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching companies'
    });
  }
}

// Get single company by company_identifier API endpoint
async function getCompanyByIdentifier(req, res) {
  try {
    const { company_identifier } = req.params;

    const query = `SELECT *, ${createdAtUtcSql('created_at')} FROM companies WHERE company_identifier = $1`;
    const result = await pool.query(query, [company_identifier]);

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Company not found'
      });
    }

    const unitsResult = await pool.query(
      `
        SELECT
          cum.id,
          cum.unit_id,
          cum.unit_name,
          cum.unit_address,
          COALESCE(
            array_agg(cua.coordinator_email_id ORDER BY cua.coordinator_email_id)
              FILTER (WHERE cua.coordinator_email_id IS NOT NULL),
            ARRAY[]::varchar[]
          ) AS coordinator_email_ids
        FROM company_unit_master cum
        LEFT JOIN coordinator_unit_assignments cua
          ON cua.company_identifier = cum.company_identifier
         AND cua.unit_id = cum.unit_id
        WHERE cum.company_identifier = $1
        GROUP BY cum.id, cum.unit_id, cum.unit_name, cum.unit_address
        ORDER BY cum.id ASC
      `,
      [company_identifier]
    );

    const companyAdminsResult = await pool.query(
      `
        SELECT id, email_id, emp_name, mobile, role, ${createdAtUtcSql('created_at')}, temp_login, login_email_sent
        FROM ifc_users
        WHERE company_identifier = $1
          AND role = 'company_admin'
        ORDER BY created_at ASC NULLS LAST, id ASC
      `,
      [company_identifier]
    );

    res.status(200).json({
      success: true,
      message: 'Company retrieved successfully',
      data: {
        ...result.rows[0],
        company_units: unitsResult.rows,
        company_admins: companyAdminsResult.rows,
      }
    });
  } catch (error) {
    console.error('Error fetching company:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching company'
    });
  }
}

async function createCompanyAdmin(req, res) {
  const { company_identifier } = req.params;
  const emailId = normalizeEmail(req.body?.email_id);
  const mobile = normalizeMobileDigits(req.body?.mobile) || null;
  const empName = String(req.body?.emp_name || '').trim() || null;

  if (!company_identifier) {
    return res.status(400).json({
      success: false,
      message: 'Company identifier is required',
    });
  }

  if (!emailId) {
    return res.status(400).json({
      success: false,
      message: 'Email is required',
    });
  }

  if (!isValidEmail(emailId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid email format',
    });
  }

  if (!mobile) {
    return res.status(400).json({
      success: false,
      message: 'Mobile number is required',
    });
  }

  const mobileError = getMobileValidationError(mobile);
  if (mobileError) {
    return res.status(400).json({
      success: false,
      message: mobileError,
    });
  }

  try {
    getPasswordPepper();

    const tempPassword = crypto.randomBytes(8).toString('hex');
    const tempPasswordHash = await hashPassword(tempPassword);
    const tempPasswordEncrypted = encryptTempPassword(tempPassword);

    const { company, companyAdmin } = await prisma.$transaction(async (tx) => {
      const existingCompany = await tx.company.findUnique({
        where: { companyIdentifier: company_identifier },
        select: {
          id: true,
          companyIdentifier: true,
          companyName: true,
        },
      });

      if (!existingCompany) {
        const error = new Error('Company not found');
        error.statusCode = 404;
        throw error;
      }

      const existingUser = await tx.ifcUser.findUnique({
        where: { emailId },
        select: { emailId: true },
      });

      if (existingUser) {
        const error = new Error('User with this email already exists');
        error.code = 'P2002';
        throw error;
      }

      const createdCompanyAdmin = await tx.ifcUser.create({
        data: {
          emailId,
          password: tempPasswordHash,
          role: 'company_admin',
          companyIdentifier: company_identifier,
          empName,
          mobile,
          tempLogin: true,
          loginEmailSent: false,
          tempPasswordEncrypted,
        },
        select: {
          id: true,
          emailId: true,
          empName: true,
          mobile: true,
          role: true,
          companyIdentifier: true,
          createdAt: true,
          tempLogin: true,
          loginEmailSent: true,
        },
      });

      return {
        company: existingCompany,
        companyAdmin: createdCompanyAdmin,
      };
    });

    try {
      const emailSent = await sendUserCreationEmail(pool, {
        userId: companyAdmin.id,
        emailId: companyAdmin.emailId,
        role: companyAdmin.role,
        userName: companyAdmin.empName || 'Company Admin',
        coordinatorName: req.user?.emp_name || 'Site Admin',
        coordinatorEmail: req.user?.email_id,
        companyName: company.companyName || company.companyIdentifier,
        tempPassword,
      });
      if (!emailSent) {
        console.warn(`Warning: failed to send company admin creation email to ${companyAdmin.emailId}`);
      }
    } catch (emailError) {
      console.error(`Company admin creation email error for ${companyAdmin.emailId}:`, emailError);
    }

    return res.status(201).json({
      success: true,
      message: 'Company admin created successfully',
      data: {
        id: companyAdmin.id,
        email_id: companyAdmin.emailId,
        emp_name: companyAdmin.empName,
        mobile: companyAdmin.mobile,
        role: companyAdmin.role,
        company_identifier: companyAdmin.companyIdentifier,
        created_at: companyAdmin.createdAt,
        temp_login: companyAdmin.tempLogin,
        login_email_sent: companyAdmin.loginEmailSent,
      },
    });
  } catch (error) {
    console.error('Error creating company admin:', error);

    if (error.statusCode === 404) {
      return res.status(404).json({
        success: false,
        message: error.message || 'Company not found',
      });
    }

    if (error.code === 'P2002') {
      return res.status(409).json({
        success: false,
        message: error.message || 'User with this email already exists',
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

// Create Company API endpoint
async function createCompany(req, res) {
  const {
    company_name,
    registered_email,
    registered_address,
    unique_identification_number,
    gst,
    pan,
    number_of_corporate_offices,
    number_of_factory_units,
    company_admins,
    company_admin_emails,
    company_admin_email,
  } = req.body;
  const companyAdminEntries = normalizeCompanyAdminEntries(company_admins, company_admin_emails, company_admin_email);
  const companyAdminEmails = companyAdminEntries.map((entry) => entry.email_id);

  // Validate required fields
  if (!company_name || !registered_email || !registered_address ||
      !unique_identification_number || !gst || !pan ||
      !number_of_corporate_offices || !number_of_factory_units || companyAdminEmails.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'All required fields must be provided, including at least one company admin email'
    });
  }

  if (companyAdminEmails.some((email) => !isValidEmail(email))) {
    return res.status(400).json({
      success: false,
      message: 'One or more company admin emails are invalid'
    });
  }

  const missingAdminMobile = companyAdminEntries.some((entry) => !entry.mobile);
  if (missingAdminMobile) {
    return res.status(400).json({
      success: false,
      message: 'Mobile number is required for every company admin',
    });
  }

  const invalidAdminMobile = companyAdminEntries
    .map((entry) => getMobileValidationError(entry.mobile))
    .find(Boolean);
  if (invalidAdminMobile) {
    return res.status(400).json({
      success: false,
      message: invalidAdminMobile,
    });
  }

  try {
    const identificationNumber = String(unique_identification_number).trim();
    if (!/^\d+$/.test(identificationNumber)) {
      return res.status(400).json({ success: false, message: 'Unique Identification Number must contain only digits' });
    }
    getPasswordPepper();

    // Generate company identifier
    const company_identifier = generateCompanyIdentifier(company_name);
    const { company, companyAdmins } = await prisma.$transaction(async (tx) => {
      // Serialize creation requests for the same number, including before migration deployment.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${identificationNumber}))::text`;
      const existingCompany = await tx.company.findFirst({
        where: { uniqueIdentificationNumber: identificationNumber },
        select: { id: true },
      });
      if (existingCompany) {
        return Promise.reject(Object.assign(new Error('Unique Identification Number already exists'), { code: 'P2002' }));
      }
      const existingAdmins = await tx.ifcUser.findMany({
        where: {
          emailId: {
            in: companyAdminEmails,
          },
        },
        select: { emailId: true },
      });

      if (existingAdmins.length > 0) {
        const existingEmails = existingAdmins.map((admin) => admin.emailId).join(', ');
        const error = new Error(`User with this company admin email already exists: ${existingEmails}`);
        error.code = 'P2002';
        throw error;
      }

      const createdCompany = await tx.company.create({
        data: {
          companyIdentifier: company_identifier,
          companyName: company_name,
          registeredEmail: registered_email,
          registeredAddress: registered_address,
          uniqueIdentificationNumber: identificationNumber,
          gst,
          pan,
          numberOfCorporateOffices: number_of_corporate_offices,
          numberOfFactoryUnits: number_of_factory_units,
          createdAt: new Date(),
        },
        select: {
          id: true,
          companyIdentifier: true,
        },
      });

      const createdCompanyAdmins = [];
      for (const companyAdminEntry of companyAdminEntries) {
        const emailId = companyAdminEntry.email_id;
        const tempPassword = crypto.randomBytes(8).toString('hex');
        const tempPasswordHash = await hashPassword(tempPassword);
        const tempPasswordEncrypted = encryptTempPassword(tempPassword);
        const createdCompanyAdmin = await tx.ifcUser.create({
          data: {
            emailId,
            password: tempPasswordHash,
            role: 'company_admin',
            companyIdentifier: company_identifier,
            tempLogin: true,
            mobile: companyAdminEntry.mobile,
            loginEmailSent: false,
            tempPasswordEncrypted,
          },
          select: {
            id: true,
            emailId: true,
            role: true,
            companyIdentifier: true,
          },
        });
        createdCompanyAdmins.push({
          id: createdCompanyAdmin.id,
          email_id: createdCompanyAdmin.emailId,
          role: createdCompanyAdmin.role,
          company_identifier: createdCompanyAdmin.companyIdentifier,
          tempPassword,
        });
      }

      return {
        company: {
          id: createdCompany.id,
          company_identifier: createdCompany.companyIdentifier,
        },
        companyAdmins: createdCompanyAdmins,
      };
    }, {
      maxWait: 10000,
      timeout: 30000,
    });

    for (const companyAdmin of companyAdmins) {
      try {
        const emailSent = await sendUserCreationEmail(pool, {
          userId: companyAdmin.id,
          emailId: companyAdmin.email_id,
          role: companyAdmin.role,
          userName: 'Company Admin',
          coordinatorName: req.user?.emp_name || 'Site Admin',
          coordinatorEmail: req.user?.email_id,
          companyName: company_name,
          tempPassword: companyAdmin.tempPassword,
        });
        if (!emailSent) {
          console.warn(`Warning: failed to send company admin creation email to ${companyAdmin.email_id}`);
        }
      } catch (emailError) {
        console.error(`Company admin creation email error for ${companyAdmin.email_id}:`, emailError);
      }
    }

    const responseCompanyAdmins = companyAdmins.map(({ tempPassword: _tempPassword, ...companyAdmin }) => companyAdmin);

    res.status(201).json({
      success: true,
      message: 'Company created successfully',
      company: {
        id: company.id,
        company_identifier: company.company_identifier,
        company_name: company_name
      },
      company_admins: responseCompanyAdmins
    });

  } catch (error) {
    console.error('Error creating company:', error);

    if (error.code === 'P2002') {
      return res.status(409).json({
        success: false,
        message: error.message || 'Company with this identifier already exists'
      });
    }

    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
}

async function getAuditors(req, res) {
  try {
    const result = await pool.query(
      `
        SELECT id, email_id, emp_name, mobile, role, ${createdAtUtcSql('created_at')}, temp_login, login_email_sent
        FROM ifc_users
        WHERE role = 'auditor'
        ORDER BY created_at DESC NULLS LAST, id DESC
      `
    );

    return res.status(200).json({
      success: true,
      message: 'Auditors retrieved successfully',
      data: result.rows,
      count: result.rows.length,
    });
  } catch (error) {
    console.error('Error fetching auditors:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch auditors',
    });
  }
}

const EMAIL_CHANGE_ALLOWED_ROLES = new Set(['company_co', 'approver', 'user', 'company_admin']);

async function searchUsersByEmail(req, res) {
  const query = normalizeEmail(req.query?.email_id);
  if (query.length < 3) {
    return res.status(400).json({ success: false, message: 'Enter at least 3 characters to search.' });
  }

  try {
    const result = await pool.query(
      `
        SELECT id, email_id, emp_name, role, company_identifier
        FROM ifc_users
        WHERE role = ANY($2::varchar[])
          AND LOWER(TRIM(email_id)) LIKE $1
        ORDER BY CASE WHEN LOWER(TRIM(email_id)) = $3 THEN 0 ELSE 1 END, email_id
        LIMIT 25
      `,
      [`%${query}%`, [...EMAIL_CHANGE_ALLOWED_ROLES], query]
    );

    return res.status(200).json({ success: true, data: result.rows });
  } catch (error) {
    console.error('Siteadmin user email search error:', error);
    return res.status(500).json({ success: false, message: 'Failed to search users.' });
  }
}

async function changeUserEmail(req, res) {
  const userId = Number(req.body?.user_id);
  const newEmail = normalizeEmail(req.body?.new_email_id);
  if (!Number.isInteger(userId) || userId <= 0) {
    return res.status(400).json({ success: false, message: 'Select a valid user.' });
  }
  if (!newEmail || newEmail.length > 255 || !isValidEmail(newEmail)) {
    return res.status(400).json({ success: false, message: 'Enter a valid new email address.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userResult = await client.query(
      'SELECT id, email_id, role FROM ifc_users WHERE id = $1 FOR UPDATE',
      [userId]
    );
    const user = userResult.rows[0];
    if (!user) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'User no longer exists.' });
    }
    if (!EMAIL_CHANGE_ALLOWED_ROLES.has(user.role)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Email changes are not enabled for this user type.' });
    }

    const oldEmail = normalizeEmail(user.email_id);
    if (newEmail === oldEmail) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'The new email is the same as the current email.' });
    }

    const duplicateResult = await client.query(
      'SELECT id FROM ifc_users WHERE LOWER(TRIM(email_id)) = $1 AND id <> $2 LIMIT 1',
      [newEmail, userId]
    );
    if (duplicateResult.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ success: false, message: 'A user with the new email already exists.' });
    }

    if (user.role === 'company_co') {
      await client.query(
        'UPDATE coordinator_unit_assignments SET coordinator_email_id = $1 WHERE LOWER(TRIM(coordinator_email_id)) = $2',
        [newEmail, oldEmail]
      );
      await client.query(
        'UPDATE user_unit_memberships SET user_email_id = $1 WHERE LOWER(TRIM(user_email_id)) = $2',
        [newEmail, oldEmail]
      );
    } else if (user.role === 'approver') {
      await client.query(
        'UPDATE approver_assignments SET approver_email_id = $1 WHERE LOWER(TRIM(approver_email_id)) = $2',
        [newEmail, oldEmail]
      );
    }

    await client.query('UPDATE ifc_users SET email_id = $1 WHERE id = $2', [newEmail, userId]);
    await client.query('COMMIT');
    return res.status(200).json({
      success: true,
      message: 'User email updated successfully. The user must sign in again with the new email.',
      data: { id: userId, old_email_id: user.email_id, email_id: newEmail, role: user.role },
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Siteadmin change user email error:', error);
    if (error.code === '23505') {
      return res.status(409).json({ success: false, message: 'The email conflicts with existing membership or assignment data.' });
    }
    return res.status(500).json({ success: false, message: 'Failed to change user email.' });
  } finally {
    client.release();
  }
}

async function createAuditor(req, res) {
  const emailId = normalizeEmail(req.body?.email_id);
  const empName = String(req.body?.emp_name || '').trim();
  const userMobile = normalizeMobileDigits(req.body?.mobile);

  if (!empName) {
    return res.status(400).json({
      success: false,
      message: 'Name is required',
    });
  }

  if (!emailId) {
    return res.status(400).json({
      success: false,
      message: 'Email ID is required',
    });
  }

  if (!isValidEmail(emailId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid email format',
    });
  }

  if (!userMobile) {
    return res.status(400).json({
      success: false,
      message: 'Mobile number is required',
    });
  }

  const mobileError = getMobileValidationError(userMobile);
  if (mobileError) {
    return res.status(400).json({
      success: false,
      message: mobileError,
    });
  }

  const client = await pool.connect();
  try {
    getPasswordPepper();
    await client.query('BEGIN');

    const existingUser = await client.query(
      'SELECT id FROM ifc_users WHERE LOWER(TRIM(email_id)) = $1 LIMIT 1',
      [emailId]
    );

    if (existingUser.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        success: false,
        message: 'User with this email already exists',
      });
    }

    const tempPassword = crypto.randomBytes(8).toString('hex');
    const tempPasswordHash = await hashPassword(tempPassword);
    const tempPasswordEncrypted = encryptTempPassword(tempPassword);

    const auditorResult = await client.query(
      `
        INSERT INTO ifc_users (
          email_id,
          emp_name,
          mobile,
          password,
          role,
          temp_login,
          login_email_sent,
          temp_password_encrypted
        )
        VALUES ($1, $2, $3, $4, 'auditor', TRUE, FALSE, $5)
        RETURNING id, email_id, emp_name, mobile, role, ${utcTs('created_at')}, temp_login, login_email_sent
      `,
      [emailId, empName, userMobile, tempPasswordHash, tempPasswordEncrypted]
    );

    await client.query('COMMIT');

    return res.status(201).json({
      success: true,
      message: 'Auditor created successfully',
      data: {
        auditor: auditorResult.rows[0],
        loginEmailQueued: true,
      },
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error creating auditor:', error);

    if (error.code === '23505') {
      return res.status(409).json({
        success: false,
        message: 'User with this email already exists',
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  } finally {
    client.release();
  }
}

async function createBusinessProcessManagementEntry(req, res) {
  try {
    const created = await createBusinessProcessMasterEntry({
      ...(req.body || {}),
      company_identifier: null,
      created_by_email: req.user?.email_id || null,
    });
    return res.status(201).json({
      success: true,
      message: 'Business Process created successfully',
      data: created,
    });
  } catch (error) {
    const statusCode = Number(error.statusCode || 500);
    if (statusCode >= 500) {
      console.error('Create siteadmin business process error:', error);
    }
    return res.status(statusCode).json({
      success: false,
      message: error.message || 'Failed to create business process',
    });
  }
}

async function getCompanyDeleteEnabled(req, res) {
  return res.status(200).json({
    success: true,
    enabled: isCompanyDeleteEnabled(),
  });
}

async function getCompanyDeletePreview(req, res) {
  const companyIdentifier = String(req.params.company_identifier || '').trim();

  if (!isCompanyDeleteEnabled()) {
    return res.status(403).json({
      success: false,
      message: 'Company deletion is available only when the server is running in development.',
    });
  }

  if (!companyIdentifier) {
    return res.status(400).json({
      success: false,
      message: 'Company identifier is required',
    });
  }

  try {
    const company = await prisma.company.findFirst({
      where: { companyIdentifier },
      select: { id: true, companyName: true },
    });

    if (!company) {
      return res.status(404).json({
        success: false,
        message: 'Company not found',
      });
    }

    const countsResult = await pool.query(
      `
        SELECT
          (SELECT COUNT(*)::int FROM control_forms WHERE company_identifier = $1) AS controls,
          (SELECT COUNT(*)::int FROM ifc_users WHERE company_identifier = $1 AND LOWER(TRIM(COALESCE(role, ''))) <> 'siteadmin') AS users,
          (SELECT COUNT(*)::int FROM ifc_users WHERE company_identifier = $1 AND LOWER(TRIM(COALESCE(role, ''))) = 'company_admin') AS company_admins,
          (SELECT COUNT(*)::int FROM ifc_users WHERE company_identifier = $1 AND LOWER(TRIM(COALESCE(role, ''))) = 'company_co') AS coordinators,
          (SELECT COUNT(*)::int FROM ifc_users WHERE company_identifier = $1 AND LOWER(TRIM(COALESCE(role, ''))) = 'approver') AS approvers,
          (SELECT COUNT(*)::int FROM ifc_users WHERE company_identifier = $1 AND LOWER(TRIM(COALESCE(role, ''))) = 'user') AS process_owners,
          (SELECT COUNT(*)::int FROM company_unit_master WHERE company_identifier = $1) AS units,
          (SELECT COUNT(*)::int FROM coordinator_unit_assignments WHERE company_identifier = $1) AS coordinator_assignments,
          (SELECT COUNT(*)::int FROM approver_assignments WHERE company_identifier = $1) AS approver_assignments
      `,
      [companyIdentifier]
    );

    const forms = await prisma.controlForm.findMany({
      where: { companyIdentifier },
      select: { formId: true },
    });
    const formIds = forms.map((form) => form.formId).filter(Boolean);
    const files = (await collectRacmS3DocumentKeys(prisma, formIds)).length;
    const counts = countsResult.rows[0] || {};

    return res.status(200).json({
      success: true,
      data: {
        company_name: company.companyName || '',
        controls: counts.controls || 0,
        users: counts.users || 0,
        company_admins: counts.company_admins || 0,
        coordinators: counts.coordinators || 0,
        approvers: counts.approvers || 0,
        process_owners: counts.process_owners || 0,
        units: counts.units || 0,
        coordinator_assignments: counts.coordinator_assignments || 0,
        approver_assignments: counts.approver_assignments || 0,
        files,
      },
    });
  } catch (error) {
    console.error('Error loading company delete preview:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load company delete details',
    });
  }
}

async function deleteCompany(req, res) {
  const companyIdentifier = String(req.params.company_identifier || '').trim();

  if (!isCompanyDeleteEnabled()) {
    return res.status(403).json({
      success: false,
      message: 'Company deletion is available only when the server is running in development.',
    });
  }

  if (!companyIdentifier) {
    return res.status(400).json({
      success: false,
      message: 'Company identifier is required',
    });
  }

  try {
    const company = await prisma.company.findFirst({
      where: { companyIdentifier },
      select: { id: true },
    });

    if (!company) {
      return res.status(404).json({
        success: false,
        message: 'Company not found',
      });
    }

    const forms = await prisma.controlForm.findMany({
      where: { companyIdentifier },
      select: { formId: true },
    });
    const formIds = forms.map((form) => form.formId).filter(Boolean);
    const docUrlsToDelete = await collectRacmS3DocumentKeys(prisma, formIds);

    try {
      for (const s3Key of docUrlsToDelete) {
        await deleteFileFromS3(s3Key);
      }
    } catch (s3Error) {
      console.error('Error deleting company documents from S3:', s3Error);
      return res.status(500).json({
        success: false,
        message: 'Error deleting associated documents from storage',
        error: s3Error.message,
      });
    }

    await prisma.$transaction(async (tx) => {
      await deleteCompanyAndRelatedRows(tx, companyIdentifier);
    }, { timeout: 180000 });

    return res.status(200).json({
      success: true,
      message: 'Company deleted successfully',
    });
  } catch (error) {
    console.error('Error deleting company:', error);
    return res.status(500).json({
      success: false,
      message: 'Error deleting company',
      error: error.message,
    });
  }
}

module.exports = {
  getCompanies,
  getCompanyByIdentifier,
  createCompany,
  createCompanyAdmin,
  getAuditors,
  createAuditor,
  searchUsersByEmail,
  changeUserEmail,
  createBusinessProcessManagementEntry,
  getCompanyDeleteEnabled,
  getCompanyDeletePreview,
  deleteCompany,
};
