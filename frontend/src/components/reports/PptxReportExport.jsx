import React, { useState } from 'react'
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Box from '@mui/material/Box'
import CircularProgress from '@mui/material/CircularProgress'
import { apiUrl } from '../../config/api'

const number = (value) => Number(value || 0)
const percent = (value, total) => String(total ? Math.round((number(value) / total) * 100) : 0)
const safeText = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char])
const FULL_CIRCLE = 21600000
const ARC_GAP = 96000
const ARC_START = 16248000

function updateDonutCharts(xml, totals) {
  const charts = [
    [
      ['Preventive / Detective Preventive Arc', number(totals.preventive_count)],
      ['Preventive / Detective Detective Arc', number(totals.detective_count)],
      ['Preventive / Detective Corrective Arc', number(totals.corrective_count)],
    ],
    [
      ['Automated / Manual Automated Arc', number(totals.automated_count)],
      ['Automated / Manual Manual Arc', number(totals.manual_count)],
      ['Automated / Manual Semi-Automated Arc', number(totals.semi_automated_count)],
    ],
    [
      ['Key / Non-Key Key Arc', number(totals.key_count)],
      ['Key / Non-Key Non-Key Arc', number(totals.non_key_count)],
    ],
  ]
  const geometryByName = new Map()

  charts.forEach((chart) => {
    const active = chart.filter(([, count]) => count > 0)
    const total = active.reduce((sum, [, count]) => sum + count, 0)
    if (!total) return
    const available = FULL_CIRCLE - ARC_GAP * active.length
    let cursor = ARC_START
    active.forEach(([name, count], index) => {
      const start = cursor
      const sweep = index === active.length - 1
        ? ARC_START - ARC_GAP - cursor + FULL_CIRCLE
        : Math.round(available * count / total)
      const end = (start + sweep) % FULL_CIRCLE
      geometryByName.set(name, { start, end })
      cursor = (end + ARC_GAP) % FULL_CIRCLE
    })
  })

  return xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (shape) => {
    const name = shape.match(/<p:cNvPr\b[^>]*\bname="([^"]+)"/)?.[1] || ''
    if (name === 'Key / Non-Key Note') return ''
    if (!charts.some((chart) => chart.some(([arcName]) => arcName === name))) return shape
    const geometry = geometryByName.get(name)
    if (!geometry) return ''
    return shape
      .replace(/(<a:gd\b[^>]*\bname="adj1"[^>]*\bfmla="val )\d+("\s*\/>)/, `$1${geometry.start}$2`)
      .replace(/(<a:gd\b[^>]*\bname="adj2"[^>]*\bfmla="val )\d+("\s*\/>)/, `$1${geometry.end}$2`)
  })
}

const xmlEscape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char])

function buildTextBody(paragraphs, { fontSize = 1000, color = '10253F', align = 'l', anchor = 't' } = {}) {
  const body = paragraphs.map((paragraph) => {
    const runs = Array.isArray(paragraph) ? paragraph : (paragraph.runs || [{ text: paragraph.text }])
    const xmlRuns = runs.map((run) => {
      const hyperlink = run.rId ? `<a:hlinkClick r:id="${xmlEscape(run.rId)}"/>` : ''
      const runColor = run.rId ? '0563C1' : color
      return `<a:r><a:rPr lang="en-IN" sz="${fontSize}"${run.bold ? ' b="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${runColor}"/></a:solidFill>${hyperlink}<a:latin typeface="Trebuchet MS"/><a:cs typeface="Trebuchet MS"/></a:rPr><a:t xml:space="preserve">${xmlEscape(run.text)}</a:t></a:r>`
    }).join('')
    const spacingAfter = Number(paragraph.spaceAfter ?? 600)
    const pPr = `<a:pPr algn="${align}"><a:spcAft><a:spcPts val="${spacingAfter}"/></a:spcAft><a:buNone/></a:pPr>`
    return `<a:p>${pPr}${xmlRuns}<a:endParaRPr lang="en-IN" sz="${fontSize}"/></a:p>`
  }).join('')
  return `<p:txBody><a:bodyPr wrap="square" lIns="24000" tIns="16000" rIns="24000" bIns="16000" rtlCol="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody>`
}

function shapeName(shape) {
  return shape.match(/<p:cNvPr\b[^>]*\bname="([^"]+)"/)?.[1] || ''
}

function shapeText(shape) {
  return [...shape.matchAll(/<a:t(?:\s+[^>]*)?>([\s\S]*?)<\/a:t>/g)].map((match) => match[1]).join(' ')
}

function replaceShapeById(xml, id, updater) {
  return xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (shape) => {
    const shapeId = shape.match(/<p:cNvPr\b[^>]*\bid="(\d+)"/)?.[1]
    return shapeId === String(id) ? updater(shape) : shape
  })
}

function replaceShapeBody(shape, paragraphs, options) {
  return shape.replace(/<p:txBody>[\s\S]*?<\/p:txBody>/, buildTextBody(paragraphs, options))
}

function simpleTextShape(shape, text, options) {
  return replaceShapeBody(shape, [text], options)
}

function setShapeY(shape, delta) {
  return shape.replace(/(<a:off\b[^>]*\by=")(\d+)("[^>]*\/?>)/, (_match, before, y, after) => `${before}${Number(y) + delta}${after}`)
}

function updateNamedShape(xml, name, updater, occurrence = 0) {
  let seen = 0
  return xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (shape) => {
    if (shapeName(shape) !== name) return shape
    if (seen++ !== occurrence) return shape
    return updater(shape)
  })
}

function setShapeText(xml, name, text, options, occurrence = 0) {
  return updateNamedShape(xml, name, (shape) => simpleTextShape(shape, text, options), occurrence)
}

function findShape(xml, predicate) {
  return [...xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)].map((match) => match[0]).find(predicate)
}

function percentValue(value, total) {
  return total ? Math.round((number(value) / total) * 100) : 0
}

function controlHeading(control, index) {
  const numberLabel = String(control.control_number || '').trim()
  const descriptor = String(control.area || control.sub_process || '').trim()
  const main = numberLabel ? `Control ${numberLabel}` : `Control ${index + 1}`
  return descriptor ? `${index + 1}. ${main} — ${descriptor}` : `${index + 1}. ${main}`
}

function controlObservationText(control) {
  const conclusion = String(control.control_design_conclusion || '').trim().toLowerCase()
  if (conclusion === 'accepted under deviation') {
    return String(control.design_deficiency_desc || '').trim()
      || String(control.control_design_procs || '').trim()
      || 'N/A'
  }
  return String(control.design_deficiency_desc || '').trim() || 'N/A'
}

function controlDescriptionParagraphs(control, index) {
  const description = String(control.standard_control_description || '').trim() || 'N/A'
  const remarks = controlObservationText(control)
  const outcome = control.outcome === 'acd'
    ? 'ACD'
    : control.outcome === 'effective_after_mitigation'
      ? 'Effective after mitigation / compensatory RACM'
      : 'Ineffective'
  return [
    [{ text: 'Conclusion: ', bold: true }, { text: outcome }],
    { runs: [{ text: 'Control Description: ', bold: true }, { text: description }], spaceAfter: 900 },
    { runs: [{ text: 'Remarks: ', bold: true }, { text: remarks }], spaceAfter: 900 },
  ]
}

function controlResponseParagraphs(control, links) {
  const response = control.response
  const responseType = String(response?.response_type || '').trim().toLowerCase()
  if (!response) {
    return [
      [{ text: 'Response: ', bold: true }, { text: 'N/A' }],
      { runs: [{ text: 'Responsibility: ', bold: true }, { text: 'N/A' }], spaceAfter: 900 },
      { runs: [{ text: 'Due Date: ', bold: true }, { text: 'N/A' }], spaceAfter: 900 },
    ]
  }
  const paragraphs = [{ runs: [{ text: 'Response: ', bold: true }, { text: String(response.explanation || '').trim() || 'N/A' }], spaceAfter: 900 }]
  if (responseType === 'compensatory_racm') {
    paragraphs.push({ runs: [{ text: 'Uploaded Documents: ', bold: true }], spaceAfter: 200 })
    if (links.length) {
      links.forEach((link) => paragraphs.push({ runs: [{ text: link.name, rId: link.rId }], spaceAfter: 650 }))
    } else {
      paragraphs.push({ runs: [{ text: 'N/A' }], spaceAfter: 650 })
    }
  } else {
    paragraphs.push({ runs: [{ text: 'Responsibility: ', bold: true }, { text: String(response.concerned_person || '').trim() || 'N/A' }], spaceAfter: 900 })
    paragraphs.push({ runs: [{ text: 'Due Date: ', bold: true }, { text: String(response.due_date || '').slice(0, 10) || 'N/A' }], spaceAfter: 900 })
  }
  return paragraphs
}

function updateOutcomePanel(xml, process) {
  const total = number(process.total_count)
  const riskTotal = number(process.high_count) + number(process.medium_count) + number(process.low_count)
  const bars = [
    { count: number(process.high_count) },
    { count: number(process.medium_count) },
    { count: number(process.low_count) },
  ]
  const widthTotal = 2560320
  let cursor = 182880
  let usedWidth = 0
  let barIndex = 0
  xml = xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (shape) => {
    const name = shapeName(shape)
    if (name === 'Panel Total Label') return replaceShapeBody(shape, [[{ text: String(process.business_process_code || process.business_process || ''), bold: true }], [{ text: 'Total Controls' }]], { fontSize: 1050, color: 'FFFFFF' })
    if (name === 'Panel Total Value') return replaceShapeBody(shape, [[{ text: String(total), bold: true }]], { fontSize: 2300, color: 'FFFFFF', align: 'r', anchor: 'ctr' })
    if (name === 'Panel High Value') return replaceShapeBody(shape, [[{ text: `${String(number(process.high_count)).padStart(2, '0')}  |  ${percentValue(process.high_count, total)}%` }]], { fontSize: 950 })
    if (name === 'Panel Medium Value') return replaceShapeBody(shape, [[{ text: `${String(number(process.medium_count)).padStart(2, '0')}  |  ${percentValue(process.medium_count, total)}%` }]], { fontSize: 950 })
    if (name === 'Panel Low Value') return replaceShapeBody(shape, [[{ text: `${String(number(process.low_count)).padStart(2, '0')}  |  ${percentValue(process.low_count, total)}%` }]], { fontSize: 950 })
    if (name === 'Panel Effective Number') return replaceShapeBody(shape, [[{ text: String(number(process.effective_count)), bold: true }]], { fontSize: 1900, align: 'ctr', anchor: 'ctr' })
    if (name === 'Panel Accepted under Deviation Number') return replaceShapeBody(shape, [[{ text: String(number(process.deviation_count)), bold: true }]], { fontSize: 1900, align: 'ctr', anchor: 'ctr' })
    if (name === 'Panel Ineffective Number') return replaceShapeBody(shape, [[{ text: String(number(process.ineffective_count)), bold: true }]], { fontSize: 1900, align: 'ctr', anchor: 'ctr' })
    if (name === 'Panel Rate Fill') {
      const fillWidth = total ? Math.round(2560320 * number(process.effective_count) / total) : 0
      return fillWidth > 0 ? shape.replace(/(<a:ext\b[^>]*\bcx=")(\d+)("[^>]*\/?>)/, `$1${fillWidth}$3`) : ''
    }
    if (name === 'Panel Rate Text') return replaceShapeBody(shape, [[{ text: `${percentValue(process.effective_count, total)}%  of controls effective` }]], { fontSize: 950, align: 'ctr' })
    if (name === 'Panel Risk Bar') {
      const count = bars[barIndex]?.count || 0
      const width = riskTotal ? (barIndex === bars.length - 1 ? widthTotal - usedWidth : Math.round(widthTotal * count / riskTotal)) : 0
      barIndex += 1
      if (!width) return ''
      usedWidth += width
      const updated = shape
        .replace(/(<a:off\b[^>]*\bx=")(\d+)("[^>]*\/?>)/, `$1${cursor}$3`)
        .replace(/(<a:ext\b[^>]*\bcx=")(\d+)("[^>]*\/?>)/, `$1${width}$3`)
      cursor += width
      return updated
    }
    return shape
  })
  return xml
}

function appendHyperlinkRelationship(relsXml, url) {
  const ids = [...relsXml.matchAll(/\bId="rId(\d+)"/g)].map((match) => Number(match[1]))
  const next = Math.max(0, ...ids) + 1
  const relation = `<Relationship Id="rId${next}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEscape(url)}" TargetMode="External"/>`
  return { relsXml: relsXml.replace('</Relationships>', `${relation}</Relationships>`), rId: `rId${next}` }
}

function updateObservationBlock(xml, titleShapeId, descriptionShapeId, responseShapeId, control, index, links) {
  xml = replaceShapeById(xml, titleShapeId, (shape) => simpleTextShape(shape, controlHeading(control, index), { fontSize: 1250, color: 'FFFFFF', anchor: 'ctr' }))
  xml = replaceShapeById(xml, descriptionShapeId, (shape) => replaceShapeBody(shape, controlDescriptionParagraphs(control, index), { fontSize: 1150 }))
  return replaceShapeById(xml, responseShapeId, (shape) => replaceShapeBody(shape, controlResponseParagraphs(control, links), { fontSize: 1100 }))
}

function updateObservationPage(baseXml, relsXml, process, controls, pageNumber) {
  let xml = baseXml
  const titleShape = findShape(xml, (shape) => shapeText(shape).includes('1. Incorrect attendance records'))
  const descriptionShape = findShape(xml, (shape) => shapeText(shape).includes('Control Description') && shapeText(shape).includes('Remarks:'))
  const responseShape = findShape(xml, (shape) => shapeText(shape).includes('Response:') && shapeText(shape).includes('Responsibility:'))
  if (!titleShape || !descriptionShape || !responseShape) throw new Error('The observation slide template is missing one or more control content areas.')
  const shapeIds = [titleShape, descriptionShape, responseShape].map((shape) => Number(shape.match(/<p:cNvPr\b[^>]*\bid="(\d+)"/)?.[1] || 0))
  let nextShapeId = Math.max(...[...xml.matchAll(/<p:cNvPr\b[^>]*\bid="(\d+)"/g)].map((match) => Number(match[1])), 0) + 1
  let nextRelId = Math.max(...[...relsXml.matchAll(/\bId="rId(\d+)"/g)].map((match) => Number(match[1])), 0) + 1
  const linkSets = []
  controls.forEach((control) => {
    const links = []
    for (const attachment of control.response?.attachments || []) {
      if (!attachment.url) continue
      const relation = appendHyperlinkRelationship(relsXml, attachment.url)
      relsXml = relation.relsXml
      links.push({ name: attachment.original_name || 'Download document', rId: relation.rId })
    }
    linkSets.push(links)
  })

  if (controls[0]) xml = updateObservationBlock(xml, ...shapeIds, controls[0], 0, linkSets[0] || [])
  if (controls[1]) {
    const templates = [titleShape, descriptionShape, responseShape]
    const detached = templates.map((shape, index) => {
      let clone = shape.replace(/(<p:cNvPr\b[^>]*\bid=")\d+("[^>]*\bname=")[^"]+("[^>]*>)/, `$1${nextShapeId++}$2${['Generated Control 2 Title', 'Generated Control 2 Observation', 'Generated Control 2 Response'][index]}$3`)
      clone = setShapeY(clone, 2420000)
      if (index === 0) return simpleTextShape(clone, controlHeading(controls[1], 1), { fontSize: 1250, color: 'FFFFFF', anchor: 'ctr' })
      if (index === 1) return replaceShapeBody(clone, controlDescriptionParagraphs(controls[1], 1), { fontSize: 1150 })
      return replaceShapeBody(clone, controlResponseParagraphs(controls[1], linkSets[1] || []), { fontSize: 1100 })
    })
    xml = xml.replace('</p:spTree>', `${detached.join('')}</p:spTree>`)
  }
  xml = updateOutcomePanel(xml, process)
  xml = setShapeText(xml, 'obs', `IFC Control Testing Summary & Key Issues — ${process.business_process}`, { fontSize: 1500, color: 'FFFFFF', anchor: 'ctr' })
  xml = setShapeText(xml, 'object 3', `Page ${pageNumber}`, { fontSize: 750 })
  return { xml, relsXml }
}

function updateDividerPage(xml, processName, pageNumber) {
  xml = setShapeText(xml, 'TextBox 2', processName, { fontSize: 3000, color: 'FFFFFF', align: 'ctr', anchor: 'ctr' })
  return setShapeText(xml, 'Slide Number Placeholder 2', String(pageNumber), { fontSize: 900, color: 'FFFFFF' })
}

function compileBusinessProcessSlides(files, data) {
  const dividerTemplate = strFromU8(files['ppt/slides/slide6.xml'])
  const observationTemplate = strFromU8(files['ppt/slides/slide7.xml'])
  const dividerRels = strFromU8(files['ppt/slides/_rels/slide6.xml.rels'])
  const observationRels = strFromU8(files['ppt/slides/_rels/slide7.xml.rels'])
  const presentation = strFromU8(files['ppt/presentation.xml'])
  let presentationRels = strFromU8(files['ppt/_rels/presentation.xml.rels'])
  let contentTypes = strFromU8(files['[Content_Types].xml'])
  const relations = [...presentationRels.matchAll(/<Relationship\b([^>]*)\/>/g)].map((match) => Object.fromEntries([...match[1].matchAll(/([A-Za-z]+)="([^"]*)"/g)].map((part) => [part[1], part[2]])))
  const relationById = new Map(relations.map((relation) => [relation.Id, relation]))
  const slideIdList = presentation.match(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/)?.[0]
  if (!slideIdList) return
  const originalSlideEntries = [...slideIdList.matchAll(/<p:sldId\b[^>]*\bid="(\d+)"[^>]*\br:id="([^"]+)"[^>]*\/>/g)].map((match) => ({ id: Number(match[1]), rid: match[2], target: relationById.get(match[2])?.Target || '' }))
  const retained = originalSlideEntries.filter((entry) => /slides\/slide[1-5]\.xml$/.test(entry.target) || /slides\/slide12\.xml$/.test(entry.target))
  const firstFive = retained.filter((entry) => /slides\/slide[1-5]\.xml$/.test(entry.target))
  const thankYou = retained.find((entry) => /slides\/slide12\.xml$/.test(entry.target))
  const generated = []
  let slideFileIndex = 13
  let slideId = Math.max(...originalSlideEntries.map((entry) => entry.id), 255) + 1
  let relNumber = Math.max(...relations.map((relation) => Number((relation.Id || '').match(/^rId(\d+)$/)?.[1] || 0)), 0) + 1
  let pageNumber = 6
  for (const process of Array.isArray(data.processes) ? data.processes : []) {
    const processControls = Array.isArray(process.observation_controls) ? process.observation_controls : []
    if (!processControls.length) continue
    const dividerPath = `ppt/slides/slide${slideFileIndex}.xml`
    const dividerRelsPath = `ppt/slides/_rels/slide${slideFileIndex}.xml.rels`
    const dividerXml = updateDividerPage(dividerTemplate, String(process.business_process || ''), pageNumber)
    files[dividerPath] = strToU8(dividerXml)
    files[dividerRelsPath] = strToU8(dividerRels)
    const dividerRid = `rId${relNumber++}`
    presentationRels = presentationRels.replace('</Relationships>', `<Relationship Id="${dividerRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${slideFileIndex}.xml"/></Relationships>`)
    contentTypes = contentTypes.replace('</Types>', `<Override PartName="/ppt/slides/slide${slideFileIndex}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`)
    generated.push({ id: slideId++, rid: dividerRid })
    slideFileIndex += 1
    pageNumber += 1

    for (let controlIndex = 0; controlIndex < processControls.length; controlIndex += 2) {
      const observationPath = `ppt/slides/slide${slideFileIndex}.xml`
      const observationRelsPath = `ppt/slides/_rels/slide${slideFileIndex}.xml.rels`
      const populated = updateObservationPage(observationTemplate, observationRels, process, processControls.slice(controlIndex, controlIndex + 2), pageNumber)
      files[observationPath] = strToU8(populated.xml)
      files[observationRelsPath] = strToU8(populated.relsXml)
      const observationRid = `rId${relNumber++}`
      presentationRels = presentationRels.replace('</Relationships>', `<Relationship Id="${observationRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${slideFileIndex}.xml"/></Relationships>`)
      contentTypes = contentTypes.replace('</Types>', `<Override PartName="/ppt/slides/slide${slideFileIndex}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`)
      generated.push({ id: slideId++, rid: observationRid })
      slideFileIndex += 1
      pageNumber += 1
    }
  }

  if (thankYou) {
    const thanksXml = strFromU8(files['ppt/slides/slide12.xml'])
    files['ppt/slides/slide12.xml'] = strToU8(setShapeText(thanksXml, 'Text 70', String(pageNumber), { fontSize: 900, color: 'FFFFFF' }))
  }
  for (const name of ['slide6.xml', 'slide7.xml', 'slide8.xml', 'slide9.xml', 'slide10.xml', 'slide11.xml']) {
    delete files[`ppt/slides/${name}`]
    delete files[`ppt/slides/_rels/${name}.rels`]
  }
  presentationRels = presentationRels.replace(/<Relationship\b(?=[^>]*\bType="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/slide")(?=[^>]*\bTarget="slides\/slide(?:6|7|8|9|10|11)\.xml")[^>]*\/>/g, '')
  contentTypes = contentTypes.replace(/<Override\b(?=[^>]*\bPartName="\/ppt\/slides\/slide(?:6|7|8|9|10|11)\.xml")[^>]*\/>/g, '')
  const entries = [...firstFive, ...generated, ...(thankYou ? [thankYou] : [])]
  const newSlideIdList = `<p:sldIdLst>${entries.map((entry) => `<p:sldId id="${entry.id}" r:id="${entry.rid}"/>`).join('')}</p:sldIdLst>`
  files['ppt/presentation.xml'] = strToU8(presentation.replace(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/, newSlideIdList))
  files['ppt/_rels/presentation.xml.rels'] = strToU8(presentationRels)
  files['[Content_Types].xml'] = strToU8(contentTypes)
}

function updateRiskDistribution(xml, totals) {
  const startX = 411480
  const totalWidth = 4206240
  const categories = [
    { name: 'High', count: number(totals.high_count), percent: percent(totals.high_count, totals.total_controls) },
    { name: 'Medium', count: number(totals.medium_count), percent: percent(totals.medium_count, totals.total_controls) },
    { name: 'Low', count: number(totals.low_count), percent: percent(totals.low_count, totals.total_controls) },
    { name: 'Unclassified', count: number(totals.unclassified_risk_count), percent: percent(totals.unclassified_risk_count, totals.total_controls) },
  ]
  const barNames = new Map(categories.map((category) => [`Risk Bar ${category.name}`, category]))
  let cursor = startX
  let allocatedWidth = 0
  const widths = categories.map((category, index) => {
    if (number(totals.total_controls) <= 0) return 0
    const width = index === categories.length - 1
      ? totalWidth - allocatedWidth
      : Math.round(totalWidth * category.count / number(totals.total_controls))
    allocatedWidth += width
    return width
  })
  const widthByName = new Map(categories.map((category, index) => [category.name, widths[index]]))

  return xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (shape) => {
    const name = shape.match(/<p:cNvPr\b[^>]*\bname="([^"]+)"/)?.[1] || ''
    if (name.startsWith('Risk Name ')) return ''
    const bar = barNames.get(name)
    if (bar) {
      const width = widthByName.get(bar.name) || 0
      if (width <= 0) return ''
      const result = shape
        .replace(/(<a:off\b[^>]*\bx=")[0-9]+("[^>]*\/?\s*>)/, `$1${cursor}$2`)
        .replace(/(<a:ext\b[^>]*\bcx=")[0-9]+("[^>]*\/?\s*>)/, `$1${width}$2`)
      cursor += width
      return result
    }
    return shape
  })
}

function updateProcessOutcomeText(xml, processes = []) {
  return xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (shape) => {
    const name = shape.match(/<p:cNvPr\b[^>]*\bname="([^"]+)"/)?.[1] || ''
    if (!/^Process .+ Status$/.test(name)) return shape
    const placeholder = shape.match(/\{\{BP(\d+)_RESULT\}\}/)
    if (!placeholder) return shape
    const process = processes[Number(placeholder[1]) - 1] || {}
    const lines = [
      `Effective: ${number(process.effective_count)}`,
      `ACD: ${number(process.deviation_count)}`,
      `Ineffective: ${number(process.ineffective_count)}`,
    ]
    const paragraphs = lines.map((line) => `<a:p><a:pPr algn="ctr"><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr><a:r><a:rPr lang="en-IN" sz="900" b="1" dirty="0"><a:solidFill><a:srgbClr val="10253F"/></a:solidFill><a:latin typeface="Trebuchet MS"/><a:cs typeface="Trebuchet MS"/></a:rPr><a:t>${safeText(line)}</a:t></a:r><a:endParaRPr lang="en-IN" sz="900"/></a:p>`).join('')
    return shape.replace(/<p:txBody>[\s\S]*?<\/p:txBody>/, `<p:txBody><a:bodyPr wrap="square" lIns="24000" tIns="10000" rIns="24000" bIns="10000" rtlCol="0" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody>`)
  })
}

function buildReplacements(data) {
  const totals = data.totals || {}
  const controls = number(totals.total_controls)
  const classified = number(totals.automated_count) + number(totals.manual_count) + number(totals.semi_automated_count)
  const processes = Array.isArray(data.processes) ? data.processes : []
  const replacements = {
    COMPANY_NAME: data.companyName,
    FINANCIAL_YEAR: data.financialYear,
    TOTAL_CONTROLS: controls,
    UNIQUE_BUSINESS_PROCESS_COUNT: processes.length,
    PROCESS_COUNT: processes.length,
    KEY_CLASSIFIED_COUNT: number(totals.key_count) + number(totals.non_key_count),
    NATURE_CLASSIFIED_COUNT: number(totals.preventive_count) + number(totals.detective_count) + number(totals.corrective_count),
    CONTROL_TYPE_CLASSIFIED_COUNT: classified,
    PREVENTIVE_COUNT: number(totals.preventive_count),
    PREVENTIVE_PERCENT: percent(totals.preventive_count, controls),
    DETECTIVE_COUNT: number(totals.detective_count),
    DETECTIVE_PERCENT: percent(totals.detective_count, controls),
    CORRECTIVE_COUNT: number(totals.corrective_count),
    CORRECTIVE_PERCENT: percent(totals.corrective_count, controls),
    CLASSIFIED_COUNT: classified,
    AUTOMATED_COUNT: number(totals.automated_count),
    AUTOMATED_PERCENT: percent(totals.automated_count, classified),
    MANUAL_COUNT: number(totals.manual_count),
    MANUAL_PERCENT: percent(totals.manual_count, classified),
    SEMI_AUTOMATED_COUNT: number(totals.semi_automated_count),
    SEMI_AUTOMATED_PERCENT: percent(totals.semi_automated_count, classified),
    KEY_CONTROL_COUNT: number(totals.key_count),
    KEY_CONTROL_PERCENT: percent(totals.key_count, number(totals.key_count) + number(totals.non_key_count)),
    NON_KEY_CONTROL_COUNT: number(totals.non_key_count),
    NON_KEY_CONTROL_PERCENT: percent(totals.non_key_count, number(totals.key_count) + number(totals.non_key_count)),
    EFFECTIVE_COUNT: number(totals.effective_count),
    EFFECTIVE_PERCENT: percent(totals.effective_count, controls),
    DEVIATION_COUNT: number(totals.deviation_count),
    TOTAL_DEVIATION_COUNT: number(totals.deviation_count),
    DEVIATION_PROCESS_COUNT: processes.filter((process) => number(process.deviation_count) > 0).length,
    INEFFECTIVE_COUNT: number(totals.ineffective_count),
    TOTAL_INEFFECTIVE_COUNT: number(totals.ineffective_count),
    INEFFECTIVE_PROCESSES: processes.filter((process) => number(process.ineffective_count) > 0).length,
    HIGH_CONTROL_COUNT: number(totals.high_count),
    MEDIUM_CONTROL_COUNT: number(totals.medium_count),
    LOW_CONTROL_COUNT: number(totals.low_count),
    UNCLASSIFIED_RISK_COUNT: number(totals.unclassified_risk_count),
    UNCLASSIFIED_RISK_PERCENT: percent(totals.unclassified_risk_count, controls),
    UNCLASSIFIED_RISK_EFFECTIVE_COUNT: number(totals.unclassified_risk_effective_count),
    UNCLASSIFIED_RISK_DEVIATION_COUNT: number(totals.unclassified_risk_deviation_count),
    UNCLASSIFIED_RISK_INEFFECTIVE_COUNT: number(totals.unclassified_risk_ineffective_count),
    HIGH_PERCENT: percent(totals.high_count, controls),
    MEDIUM_PERCENT: percent(totals.medium_count, controls),
    LOW_PERCENT: percent(totals.low_count, controls),
  }
  for (const risk of ['HIGH', 'MEDIUM', 'LOW']) {
    for (const outcome of ['EFFECTIVE', 'DEVIATION', 'INEFFECTIVE']) {
      replacements[`${risk}_${outcome}_COUNT`] = number(totals[`${risk.toLowerCase()}_${outcome.toLowerCase()}_count`])
    }
  }
  processes.slice(0, 10).forEach((process, index) => {
    const n = index + 1
    replacements[`BUSINESS_PROCESS_${n}`] = process.business_process
    replacements[`BP${n}_COUNT`] = number(process.total_count)
    replacements[`BP${n}_RESULT`] = `${number(process.effective_count)} effective · ${number(process.deviation_count)} deviation · ${number(process.ineffective_count)} ineffective`
  })
  for (let n = processes.length + 1; n <= 10; n += 1) {
    replacements[`BUSINESS_PROCESS_${n}`] = ''
    replacements[`BP${n}_COUNT`] = 0
    replacements[`BP${n}_RESULT`] = ''
  }
  // Preserve the template's fixed COSO values of 17 principles and 5 components.
  replacements.BP2_COUNT = replacements.BP2_COUNT ?? 0
  return Object.fromEntries(Object.entries(replacements).map(([key, value]) => [key, safeText(value)]))
}

function fillPresentation(arrayBuffer, data) {
  const files = unzipSync(new Uint8Array(arrayBuffer))
  const replacements = buildReplacements(data)
  const processCount = Array.isArray(data.processes) ? Math.min(data.processes.length, 10) : 0
  Object.keys(files).forEach((path) => {
    if (!/^ppt\/slides\/slide\d+\.xml$/.test(path)) return
    let xml = strFromU8(files[path])
    if (path === 'ppt/slides/slide4.xml') {
      xml = updateDonutCharts(xml, data.totals || {})
    }
    if (path === 'ppt/slides/slide5.xml') {
      xml = updateRiskDistribution(xml, data.totals || {})
      xml = updateProcessOutcomeText(xml, data.processes || [])
    }
    if (path === 'ppt/slides/slide3.xml') {
      const firstRowY = 1828800
      const rowStep = 429768
      const totalRuleY = firstRowY + Math.min(processCount, 8) * rowStep + 73152
      const totalLabelY = totalRuleY + 73152
      xml = xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (shape) => {
        const name = shape.match(/<p:cNvPr\b[^>]*\bname="([^"]+)"/)?.[1] || ''
        const rowMatch = name.match(/^Fn (\d+) (?:Name|Track|Bar|Value)$/)
        if (rowMatch && Number(rowMatch[1]) > Math.min(processCount, 8)) return ''
        const nextY = name === 'Total Rule' ? totalRuleY : (name === 'Total Label' || name === 'Total Value' ? totalLabelY : null)
        return nextY === null ? shape : shape.replace(/(<a:off\b[^>]*\by=")[0-9]+("[^>]*\/?\s*>)/, `$1${nextY}$2`)
      })
    }
    if (path === 'ppt/slides/slide5.xml') {
      const processCards = ['Purchase', 'Production', 'Inventory', 'Sales', 'Capex', 'Treasury', 'Taxation', 'FSCP', 'HR', 'ITGC']
      const cardNumberByShape = new Map(processCards.flatMap((card, index) => [
        [`Process ${card}`, index + 1],
        [`Process ${card} Name`, index + 1],
        [`Process ${card} Status`, index + 1],
      ]))
      xml = xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (shape) => {
        const name = shape.match(/<p:cNvPr\b[^>]*\bname="([^"]+)"/)?.[1] || ''
        const cardNumber = cardNumberByShape.get(name)
        return cardNumber && cardNumber > processCount ? '' : shape
      })
    }
    xml = xml.replace(/\{\{([A-Z0-9_]+)\}\}/g, (placeholder, key) => replacements[key] ?? '')
    files[path] = strToU8(xml)
  })
  compileBusinessProcessSlides(files, data)
  return zipSync(files, { level: 6 })
}

export default function PptxReportExport({ templateUrl, dataEndpoint, financialYear = '', disabled = false }) {
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')

  const generate = async () => {
    if (!financialYear || !dataEndpoint) return
    setGenerating(true)
    setError('')
    try {
      const query = new URLSearchParams({ financial_year: financialYear })
      const dataResponse = await fetch(apiUrl(`${dataEndpoint}?${query}`), { credentials: 'include' })
      const result = await dataResponse.json()
      if (!dataResponse.ok || !result?.success) throw new Error(result?.message || 'Could not load report data')
      const templateResponse = await fetch(templateUrl)
      if (!templateResponse.ok) throw new Error('Could not load the PowerPoint template')
      const file = fillPresentation(await templateResponse.arrayBuffer(), result.data)
      const blob = new Blob([file], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `IFC_Report_${String(result.data.companyName || 'Company').replace(/[^a-z0-9_-]+/gi, '_')}_${String(financialYear).replace(/[^a-z0-9_-]+/gi, '_')}.pptx`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      setError(err.message || 'Could not generate the PowerPoint report')
    } finally {
      setGenerating(false)
    }
  }

  return <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
    <Button variant="contained" disabled={disabled || !financialYear || !dataEndpoint || generating} onClick={generate}>
      {generating ? <><CircularProgress size={18} sx={{ mr: 1 }} />Generating…</> : 'Export PPTX Report'}
    </Button>
    {error ? <Alert severity="error" sx={{ width: '100%', py: 0 }}>{error}</Alert> : null}
  </Box>
}
