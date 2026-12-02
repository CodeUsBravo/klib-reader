import { describe, expect, it } from 'vitest';
import {
  isKLibNoteContainer,
  klibCleanNote,
  klibNoteMarker,
  klibNoteRange,
  klibNoteRefKind,
} from '@/app/reader/utils/klibPageNotes';

const xhtml = (body: string): Document =>
  new DOMParser().parseFromString(
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>t</title></head><body>${body}</body></html>`,
    'application/xhtml+xml',
  );

const html = (body: string): Document =>
  new DOMParser().parseFromString(`<html><body>${body}</body></html>`, 'text/html');

const noteText = (doc: Document, id: string, marker: string) => {
  const range = klibNoteRange(doc, doc.getElementById(id)!)!;
  const holder = doc.createElement('div');
  holder.append(klibCleanNote(doc, range, marker, true));
  return holder;
};

describe('KLib page notes: which links are note references', () => {
  it('takes declared references, raised numbers and plain numbered links', () => {
    const doc = xhtml(`
      <p>Text<a epub:type="noteref" href="#n1" id="a">1</a> more.</p>
      <p>Text<sup><a href="notes.xhtml#n2" id="b">2</a></sup> more.</p>
      <p>Text<a href="#n3" class="footnote-ref" id="c"><sup>3</sup></a> more.</p>
      <p>See <a href="ch2.xhtml" id="e">chapter two</a>.</p>`);
    const kind = (id: string) => klibNoteRefKind(doc.getElementById(id) as HTMLAnchorElement);
    expect(kind('a')).toBe('declared');
    expect(kind('b')).toBe('super');
    expect(kind('c')).toBe('declared');
    expect(kind('e')).toBeNull();
    // A plain numbered link counts when it is not one of a list of numbers.
    const lone = xhtml('<div><p>Text <a href="#n4" id="d">[4]</a> more.</p></div>');
    expect(klibNoteRefKind(lone.getElementById('d') as HTMLAnchorElement)).toBe('plain');
    expect(kind('a') && klibNoteRefKind(doc.querySelector('p a') as HTMLAnchorElement)).toBe(
      'declared',
    );
  });

  it('leaves out backlinks and links inside the notes themselves', () => {
    const doc = html(`
      <p>Body<sup><a href="#fn1" id="r">1</a></sup></p>
      <section class="footnotes" role="doc-endnotes"><ol>
        <li id="fn1"><p>A note <a href="#r" id="back" class="footnote-back">↩</a></p></li>
        <li id="fn2"><p>See also <sup><a href="#fn1" id="inner">1</a></sup></p></li>
      </ol></section>`);
    expect(klibNoteRefKind(doc.getElementById('back') as HTMLAnchorElement)).toBeNull();
    expect(klibNoteRefKind(doc.getElementById('inner') as HTMLAnchorElement)).toBeNull();
    expect(klibNoteRefKind(doc.getElementById('r') as HTMLAnchorElement)).toBe('super');
  });

  it('knows a notes container', () => {
    const doc = xhtml(
      '<aside id="a"/><div id="b" class="footnotes"/><section id="c" epub:type="endnotes"/><p id="d" class="text"/>',
    );
    expect(isKLibNoteContainer(doc.getElementById('a')!)).toBe(true);
    expect(isKLibNoteContainer(doc.getElementById('b')!)).toBe(true);
    expect(isKLibNoteContainer(doc.getElementById('c')!)).toBe(true);
    expect(isKLibNoteContainer(doc.getElementById('d')!)).toBe(false);
  });

  it('shows the marker without its brackets', () => {
    expect(klibNoteMarker(' [12] ')).toBe('12');
    expect(klibNoteMarker('(a)')).toBe('a');
    expect(klibNoteMarker('*')).toBe('*');
  });
});

describe('KLib page notes: reading a note', () => {
  it('reads an EPUB 3 aside, without its number twice', () => {
    const doc = xhtml(
      '<p>x<a epub:type="noteref" href="#fn1">1</a></p><aside epub:type="footnote" id="fn1"><p>The note.</p></aside>',
    );
    const note = noteText(doc, 'fn1', '1');
    expect(note.textContent).toBe('1 The note.');
    expect(note.querySelector('.mark')?.textContent).toBe('1');
  });

  it('reads a list item and drops its backlink', () => {
    const doc = html(
      '<ol><li id="fn1"><p>First note. <a href="#r1" class="footnote-back">↩︎</a></p></li><li id="fn2"><p>Second.</p></li></ol>',
    );
    const note = noteText(doc, 'fn1', '1');
    expect(note.textContent?.trim()).toBe('1 First note.');
    expect(note.querySelector('a')).toBeNull();
  });

  it('reads a numbered paragraph, raising its own number', () => {
    const doc = html(
      '<p class="nota" id="n1"><a href="ch2.xhtml#r1">1</a> One.</p><p class="nota" id="n2"><a href="ch2.xhtml#r2">2</a> Two.</p>',
    );
    const note = noteText(doc, 'n1', '1');
    expect(note.textContent).toBe('1 One.');
    expect(note.querySelector('.mark')?.textContent).toBe('1');
    expect(note.querySelector('[id]')).toBeNull();
  });

  it('reads a definition', () => {
    const doc = html('<dl><dt id="t">Term</dt><dd>Meaning one</dd><dd>two</dd><dt>Next</dt></dl>');
    const range = klibNoteRange(doc, doc.getElementById('t')!)!;
    expect(range.toString()).toBe('TermMeaning onetwo');
  });
});
