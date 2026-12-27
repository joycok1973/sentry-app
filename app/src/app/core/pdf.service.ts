import { Injectable } from '@angular/core';
import { ParsedStatement, TextItem, parseStatement } from './statement-parser';

@Injectable({ providedIn: 'root' })
export class PdfService {
  /** Reads a bank statement PDF in the browser and returns the parsed rows plus a SHA-256 of the file. */
  async parse(file: File): Promise<{ statement: ParsedStatement; fileHash: string }> {
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    const fileHash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');

    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf/pdf.worker.min.mjs', document.baseURI).href;
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise;
    const items: TextItem[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      for (const it of content.items as { str: string; width: number; transform: number[] }[]) {
        if (typeof it.str === 'string') items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, page: p });
      }
    }
    return { statement: parseStatement(items), fileHash };
  }
}
