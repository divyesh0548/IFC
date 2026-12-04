/**
 * DB columns users may map Excel headers to during bulk import.
 * Matches manual RACM create: only coordinator-editable content fields.
 * Excludes server / workflow columns (e.g. doc_uploaded_by_user, active, status,
 * sample_size, due_date from cells — due_date/reminder come from upload form only).
 * financial_year is set on the upload step, not from Excel columns.
 */
export const RACM_BULK_IMPORT_MAPPABLE_FIELDS = [
  'control_number',
  'area',
  'risk_heat',
  'standard_control_description',
  'sub_process',
  'risk_description',
  'whether_fraud_risks_exist',
  'control_objective',
  'process_walkthrough',
  'control_relies_on_ipe',
  'audit_evidence_accuracy',
  'ipe_reference',
  'key_control',
  'application_name',
  'control_performer',
  'control_owner',
  'control_type_fo',
  'control_type_ma',
  'nature_of_control',
  'control_frequency',
]

export const RACM_FIELD_LABELS = {
  control_number: 'Control Number',
  area: 'Area',
  risk_heat: 'Risk Heat',
  standard_control_description: 'Standard Control Description',
  sub_process: 'Sub Process',
  risk_description: 'Risk Description',
  whether_fraud_risks_exist: 'Whether Fraud Risks Exist',
  control_objective: 'Control Objective',
  process_walkthrough: 'Process Activity and Walkthrough Details',
  control_relies_on_ipe: 'Does the Control Rely on  IPE?',
  audit_evidence_accuracy: 'Will we obtain audit evidence of the accuracy and completeness of information produced by the entity by testing controls or by performing procedures directly on the information?  ',
  ipe_reference: 'IPE Reference',
  key_control: 'Key Control',
  application_name: 'Application Name',
  control_performer: 'Control Performer',
  control_design_procs: 'Procedures to Evaluate Design and Implementation',
  control_type_fo: 'Type of control (Operational/Financial)',
  control_type_ma: 'Type of control (Manual/ Automated)',
  nature_of_control: 'Nature of Control (Preventive/Detective)',
  control_owner: 'Process Owner',
  control_frequency: 'Control Frequency',
  sample_size: 'Sample Size',
  sample_required: 'Sample Required',
  control_design_conclusion: 'Conclusion on Design of Control',
  design_deficiency_desc: 'Description of Deficiency in Control Design',
  doc_uploaded_by_user: 'Documents Uploaded by User',
  remarks_by_user: 'Remarks by User',
  active: 'Active',
  approved_rejected: 'Approved/Rejected',
  status: 'Status',
  reason_by_approver: 'Reason by Approver',
}

// Requested display priority for "Control Details" section.
export const CONTROL_DETAIL_SEQUENCE = [
  'control_objective',
  'standard_control_description',
  'process_walkthrough',
  'control_type_fo',
  'control_relies_on_ipe',
  'ipe_reference',
  'audit_evidence_accuracy',
  'nature_of_control',
  'control_type_ma',
  'key_control',
  'application_name',
  'control_frequency',
  'control_performer',
  'control_owner',
  'whether_fraud_risks_exist',
]

/** sessionStorage payload for Excel → column map step */
export const RACM_BULK_IMPORT_SESSION_KEY = 'ifc_racm_bulk_import_v1'

export const orderControlDetailKeys = (keys, fallbackOrder = []) => {
  const preferredIndex = new Map(CONTROL_DETAIL_SEQUENCE.map((key, index) => [key, index]))
  const fallbackIndex = new Map(fallbackOrder.map((key, index) => [key, index]))

  return [...keys].sort((a, b) => {
    const aPreferred = preferredIndex.has(a)
    const bPreferred = preferredIndex.has(b)

    if (aPreferred && bPreferred) {
      return preferredIndex.get(a) - preferredIndex.get(b)
    }
    if (aPreferred) return -1
    if (bPreferred) return 1

    return (fallbackIndex.get(a) ?? Number.MAX_SAFE_INTEGER) - (fallbackIndex.get(b) ?? Number.MAX_SAFE_INTEGER)
  })
}

/** Approver-filled design / implementation fields (read-only section on form detail pages). */
export const APPROVAL_SECTION_FIELD_KEYS = [
  'control_design_procs',
  'control_design_conclusion',
  'design_deficiency_desc',
]

export const DESIGN_IMPLEMENTATION_SECTION_KEY = 'design_implementation'
export const DESIGN_IMPLEMENTATION_SECTION_TITLE = 'Design and Implementation'
export const DOCUMENTS_APPROVAL_SECTION_TITLE = 'Documents & Approval'

/** Full-width row in Documents & Approval grid — two remark fields side by side (50% each on md+). */
export const DOCUMENTS_APPROVAL_REMARKS_ROW_SX = {
  gridColumn: { xs: '1', md: '1 / -1' },
  display: 'grid',
  gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)' },
  gap: 3,
}

export function hasRacmFieldValue(value) {
  return value !== null && value !== undefined && value !== '' && String(value).trim() !== ''
}

export function getPopulatedApprovalSectionFields(formData, keys = APPROVAL_SECTION_FIELD_KEYS) {
  if (!formData) return []
  return keys.filter((key) => hasRacmFieldValue(formData[key]))
}

export function hasPopulatedApprovalSectionFields(formData, keys = APPROVAL_SECTION_FIELD_KEYS) {
  return getPopulatedApprovalSectionFields(formData, keys).length > 0
}

export function getDesignImplementationExtraFields(fieldDefinitions) {
  return (Array.isArray(fieldDefinitions) ? fieldDefinitions : [])
    .filter((field) => (
      !field.is_fixed
      && String(field.section_key || '').trim() === DESIGN_IMPLEMENTATION_SECTION_KEY
    ))
    .sort((a, b) => Number(a.display_order || 0) - Number(b.display_order || 0))
}

export function getPopulatedDesignImplementationExtraFields(fieldDefinitions, dynamicValues) {
  return getDesignImplementationExtraFields(fieldDefinitions).filter((field) => (
    hasRacmFieldValue(dynamicValues?.[field.field_key])
  ))
}

export function hasDesignImplementationSectionContent(formData) {
  if (!formData) return false
  if (hasPopulatedApprovalSectionFields(formData)) return true
  return getPopulatedDesignImplementationExtraFields(
    formData.field_definitions,
    formData.dynamic_values
  ).length > 0
}

export function isCoordinatorAssignedRacm(form) {
  if (!form) return false
  const flag = form.assigned_to_coordinator ?? form.assignedToCoordinator
  if (flag === true || flag === 1) return true
  if (flag === false || flag === 0 || flag == null) return false
  const normalized = String(flag).trim().toLowerCase()
  return normalized === 'true' || normalized === '1'
}

function parseTruthyApiBoolean(value) {
  if (value === true || value === 1) return true
  if (value === false || value === 0 || value == null) return false
  const normalized = String(value).trim().toLowerCase()
  return normalized === 'true' || normalized === '1'
}

function isDeficiencyResponseSubmitted(form) {
  const deficiencyResponseStatus = String(
    form?.deficiency_response_status ?? form?.deficiencyResponseStatus ?? ''
  ).trim().toLowerCase()
  return deficiencyResponseStatus === 'submitted_for_review'
}

/**
 * Returns a reason string when a RACM cannot be re-assigned, or '' when it can.
 * A coordinator may re-assign an already-active/assigned RACM (replacing the
 * current process owner), but not while a change request or approval lifecycle
 * lock is active, or when the process owner has declared no further submission.
 */
export function getRacmReassignmentBlockMessage(form) {
  if (parseTruthyApiBoolean(form?.pending_changes ?? form?.pendingChanges)) {
    return 'This RACM has a pending change request and cannot be re-assigned until it is reviewed.'
  }
  const status = String(form?.status || '').trim().toLowerCase()
  if (status === 'sent for approval') {
    return 'This RACM is sent for approval and cannot be re-assigned.'
  }
  const conclusion = String(form?.control_design_conclusion || '').trim().toLowerCase()
  if (conclusion === 'failed') return 'Failed RACMs are read-only and cannot be re-assigned.'
  if (conclusion === 'effective' || conclusion === 'accepted under deviation') {
    return 'This RACM has been approved (Effective / Accepted Under Deviation) and cannot be re-assigned.'
  }
  if (isDeficiencyResponseSubmitted(form)) {
    return 'Mitigation/Compensatory Plans has been submitted for this RACM and it cannot be re-assigned.'
  }
  const declaredNoFurther = form?.no_further_submission_declared ?? form?.process_owner_declaration?.no_furthure_submission
  if (parseTruthyApiBoolean(declaredNoFurther)) {
    return 'The process owner has declared no further submission, so it cannot be re-assigned.'
  }
  return ''
}

/** Process owner counts as assigned only when user exists in the RACM unit (not bulk-upload placeholder). */
export function hasValidProcessOwnerAssignment(form) {
  if (!form) return false
  if (form.has_valid_process_owner_assignment !== undefined && form.has_valid_process_owner_assignment !== null) {
    return parseTruthyApiBoolean(form.has_valid_process_owner_assignment)
  }
  return false
}

export function isRacmProcessOwnerAssigned(form) {
  return hasValidProcessOwnerAssignment(form)
}

export function isRacmAssigned(form) {
  if (form?.is_racm_assigned !== undefined && form.is_racm_assigned !== null) {
    return parseTruthyApiBoolean(form.is_racm_assigned)
  }
  return isCoordinatorAssignedRacm(form) || hasValidProcessOwnerAssignment(form)
}

/** Process owner / RACM assignment label for display (coordinator self-assign, name+email, or fallback). */
export function getRacmProcessOwnerDisplayValue(form) {
  if (!form) return '-'
  if (isCoordinatorAssignedRacm(form)) {
    const coordinatorEmail = String(
      form.coordinator_assigned_by ?? form.coordinatorAssignedBy ?? ''
    ).trim()
    return coordinatorEmail ? `Coordinator (${coordinatorEmail})` : 'Coordinator (Self)'
  }
  const name = String(form.control_owner_name ?? form.controlOwnerName ?? '').trim()
  const email = String(form.control_owner ?? form.controlOwner ?? '').trim()
  if (name && email && name.toLowerCase() !== email.toLowerCase()) {
    return `${name} (${email})`
  }
  return name || email || '-'
}

export const REJECTED_RESUBMIT_MESSAGE =
  'Rejected RACMs require updated remarks and newly uploaded documents before resubmitting for approval.'

export function getRejectedResubmitEligibility({
  formData,
  remarksByUser,
  uploadedDocs = [],
  pendingUploadCount = 0,
}) {
  const remarksChanged = String(remarksByUser ?? '').trim() !== String(formData?.remarks_by_user ?? '').trim()
  const rejectionTs = formData?.last_rejected_at || formData?.approval_status_change_timestamp
  const rejectionTime = rejectionTs ? new Date(rejectionTs).getTime() : NaN
  const hasNewDocSinceRejection = uploadedDocs.some((doc) => {
    if (!doc?.created_at || Number.isNaN(rejectionTime)) return false
    return new Date(doc.created_at).getTime() > rejectionTime
  })

  return {
    ok: remarksChanged && hasNewDocSinceRejection,
    remarksChanged,
    hasNewDocSinceRejection,
    hasPendingUploads: pendingUploadCount > 0,
    message: REJECTED_RESUBMIT_MESSAGE,
  }
}
