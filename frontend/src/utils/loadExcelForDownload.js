import { toast } from 'react-hot-toast'

export async function loadExcelForDownload() {
  try {
    return await import('xlsx')
  } catch (error) {
    console.error('Could not load Excel export', error)
    toast.error('Could not load Excel export. Please refresh the page and try again.')
    return null
  }
}
