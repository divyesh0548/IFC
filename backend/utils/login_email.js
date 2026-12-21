const { sendEmail } = require('./send_email');
const {
  encryptIfcUserTempPassword,
  decryptIfcUserTempPassword,
} = require('./ifc_user_password');

function encryptTempPassword(tempPassword) {
  return encryptIfcUserTempPassword(tempPassword);
}

function decryptTempPassword(encryptedTempPassword) {
  return decryptIfcUserTempPassword(encryptedTempPassword);
}

function getPortalUrl() {
  return String(process.env.FRONTEND_URL || 'http://localhost:80')
    .trim()
    .replace(/\/+$/, '');
}

function buildUserCreationEmail({
  emailId,
  role,
  userName,
  coordinatorName,
  coordinatorEmail,
  companyName,
  tempPassword,
}) {
  const genericGreetingLabel = String(role || '').trim().toLowerCase() === 'approver' ? 'Approver' : 'User';
  const resolvedUserName = String(userName || '').trim() || genericGreetingLabel;
  const resolvedCoordinatorName = String(coordinatorName || '').trim() || 'Company Admin';
  const resolvedCompanyName = String(companyName || '').trim() || 'IFC';
  const portalUrl = getPortalUrl();
  const welcomeVideoUrl = `${portalUrl}/welcome-video`;
  const normalizedRole = String(role || '').trim().toLowerCase();
  const welcomeSubject = 'Welcome to STRATA - IFC Portal';

  if (normalizedRole === 'auditor') {
    return {
      subject: welcomeSubject,
      text: `Hi ${String(userName || '').trim() || 'Auditor'},

Your Strata auditor account is ready.

You have read-only access to review company and user records, RACMs, and supporting evidence across the audit workspace. Use the dashboard filters to find the records you need for your review.

Sign in using these temporary credentials:
Email ID: ${emailId}
Temporary password: ${tempPassword}
Portal: ${portalUrl}

You will be asked to set a new password when you first sign in. Keep your credentials private.

For access assistance, contact the site administrator. For website issues or suggestions, use Help on your home page.

Watch the shared introductory video: ${welcomeVideoUrl}

Regards,
Strata`,
    };
  }

  if (normalizedRole === 'company_admin') {
    return {
      subject: welcomeSubject,
      text: `Hi ${resolvedUserName},

Your account has been created for company ${resolvedCompanyName}.

As Company Admin, you can create and manage units for ${resolvedCompanyName}, add coordinators and approvers, and manage their assignments across the company.

Watch the shared introductory video: ${welcomeVideoUrl}

Here are your login credentials. (This is a temporary password, please change it after logging in.)

Email ID: ${emailId}
Password: ${tempPassword}
Portal: ${portalUrl}

If you need any assistance during setup, please reach out to the siteadmin.

Thanks & Regards,
${resolvedCoordinatorName}`,
    };
  }

  if (normalizedRole === 'company_co') {
    return {
      subject: welcomeSubject,
      text: `Hi ${resolvedUserName},

Hope you're having a good week!

I am ${resolvedCoordinatorName} at ${resolvedCompanyName} organization. We have been engaged to carry out an internal financial control review. This is a yearly exercise. If you have not participated before, we’ve put together a short introductory video (just a few minutes) to get you up to speed. You can watch it here: ${welcomeVideoUrl}

You have been assigned as Company Coordinator in ${resolvedCompanyName}

Here is a brief overview of Internal Financial Controls.

Internal financial controls are the everyday steps we take to keep our financial information accurate and safe. IFC testing checks whether those steps are working.

The control flow is as follows: Process Owner upload evidence that they have performed the control. Auditor will review it and pass or fail the control based on whether it is working effectively. That's it!

Here are your login credentials. (This is a temporary password, please change it after logging in.)

Email ID: ${emailId}
Password: ${tempPassword}
Portal: ${portalUrl}

Thanks & Regards,
${resolvedCoordinatorName}
${resolvedCompanyName}`,
    };
  }

  if (normalizedRole === 'approver') {
    return {
      subject: welcomeSubject,
      text: `Hi ${resolvedUserName},

Hope you're having a good week!

I am ${resolvedCoordinatorName} at ${resolvedCompanyName} organization. We have been engaged to carry out an internal financial control review. This is a yearly exercise. If you have not participated before, we’ve put together a short introductory video (just a few minutes) to get you up to speed. You can watch it here: ${welcomeVideoUrl}

You have been assigned as approver in ${resolvedCompanyName}

Here is a brief overview of Internal Financial Controls.

Internal financial controls are the everyday steps we take to keep our financial information accurate and safe. IFC testing checks whether those steps are working.

The control flow is as follows: Process Owner upload evidence that they have performed the control. Auditor will review it and pass or fail the control based on whether it is working effectively. That's it!

Here are your login credentials. (This is a temporary password, please change it after logging in.)

Email ID: ${emailId}
Password: ${tempPassword}
Portal: ${portalUrl}

Thanks & Regards,
${resolvedCoordinatorName}
${resolvedCompanyName}`,
    };
  }

  return {
    subject: welcomeSubject,
    text: `Hi ${resolvedUserName},

Hope you're having a good week!

I am ${resolvedCoordinatorName} at ${resolvedCompanyName} organization. We have been engaged to carry out an internal financial control review. This is a yearly exercise. If you have not participated before, we’ve put together a short introductory video (just a few minutes) to get you up to speed. You can watch it here: ${welcomeVideoUrl}

Here is a brief overview of Internal Financial Controls.

Internal financial controls are the everyday steps we take to keep our financial information accurate and safe. IFC testing checks whether those steps are working.

The control flow is as follows: You upload evidence that you've performed the control. Our Auditor reviews it and passes or fails the control based on whether it is working effectively. That's it!

Your evidence is the proof that shows our controls are doing their job.

Here are your login credentials. (This is a temporary password, please change it after logging in.)

Email ID: ${emailId}
Password: ${tempPassword}
Portal: ${portalUrl}

Thanks & Regards,
${resolvedCoordinatorName}
${resolvedCompanyName}`,
  };
}

async function claimLoginEmailSend(client, userId) {
  // A manual reset can cancel a welcome email after the worker loads it.
  const result = await client.query(
    `
      UPDATE ifc_users
      SET login_email_sent = TRUE
      WHERE id = $1
        AND temp_login IS TRUE
        AND NULLIF(TRIM(temp_password_encrypted), '') IS NOT NULL
        AND COALESCE(login_email_sent, FALSE) = FALSE
      RETURNING id
    `,
    [userId]
  );
  return result.rowCount > 0;
}

async function releaseLoginEmailSend(client, userId) {
  await client.query(
    `
      UPDATE ifc_users
      SET login_email_sent = FALSE
      WHERE id = $1
    `,
    [userId]
  );
}

async function clearTempPassword(client, userId) {
  await client.query(
    `
      UPDATE ifc_users
      SET temp_password_encrypted = NULL
      WHERE id = $1
    `,
    [userId]
  );
}

async function deliverLoginEmail(client, userId, emailId, emailPayload) {
  const claimed = await claimLoginEmailSend(client, userId);
  if (!claimed) {
    return 'skipped';
  }

  try {
    const welcomeEmailFooter = 'For technical assistance, please contact Divyesh Parmar at +91 9724331253 or Dhruvit Prajapati at +91 8866530723.';
    const signatureIndex = Math.max(
      emailPayload.text.lastIndexOf('\n\nThanks & Regards,'),
      emailPayload.text.lastIndexOf('\n\nRegards,')
    );
    const emailText = signatureIndex >= 0
      ? `${emailPayload.text.slice(0, signatureIndex)}\n\n${welcomeEmailFooter}${emailPayload.text.slice(signatureIndex)}`
      : `${emailPayload.text}\n\n${welcomeEmailFooter}`;
    const sent = await sendEmail(emailId, emailPayload.subject, emailText, {
      idempotencyKey: `login-email:${userId}:${emailText}`,
    });
    if (!sent) {
      await releaseLoginEmailSend(client, userId);
      return 'failed';
    }
    await clearTempPassword(client, userId);
    return 'sent';
  } catch (error) {
    await releaseLoginEmailSend(client, userId);
    throw error;
  }
}

async function sendUserCreationEmail(client, {
  userId,
  emailId,
  role,
  userName,
  coordinatorName,
  coordinatorEmail,
  companyName,
  tempPassword,
}) {
  const emailPayload = buildUserCreationEmail({
    emailId,
    role,
    userName,
    coordinatorName,
    coordinatorEmail,
    companyName,
    tempPassword,
  });

  const result = await deliverLoginEmail(client, userId, emailId, emailPayload);
  return result === 'sent' || result === 'skipped';
}

async function sendPendingLoginEmail(client, userRow) {
  const emailId = String(userRow.email_id || '').trim();
  if (!emailId || !userRow.temp_password_encrypted) {
    return 'skipped';
  }

  const tempPassword = decryptTempPassword(userRow.temp_password_encrypted);
  const emailPayload = buildUserCreationEmail({
    emailId,
    role: userRow.role,
    userName: userRow.emp_name,
    companyName: userRow.company_name,
    tempPassword,
  });

  return deliverLoginEmail(client, userRow.id, emailId, emailPayload);
}

module.exports = {
  encryptTempPassword,
  decryptTempPassword,
  buildUserCreationEmail,
  sendUserCreationEmail,
  sendPendingLoginEmail,
};
