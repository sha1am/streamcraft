import {test} from 'node:test'
import assert from 'node:assert/strict'
import {themeFor, themeNames, schemes} from '../src/composition.ts'
import {copyReview, cleanTopic, fitTopic, heading, publishingWarning, withTopic, youtubeTitle} from '../src/publishing.ts'

test('one identity drives numbering, exact titles and warning without trimming',()=>{
  const project={video:{playlistTitle:'C Programming: A Modern Approach',number:1},brief:{topic:'Preface & Introduction'}, content:{}}
  assert.equal(youtubeTitle(heading(project)), 'C Programming: A Modern Approach | 01 – Preface & Introduction')
  const next=withTopic({...project,video:{...project.video,number:100}},'Chapter 1: A | B')
  assert.equal(next.content.selectedTitle, 'C Programming: A Modern Approach | 100 – Chapter 1: A | B')
  assert.equal(publishingWarning('é'.repeat(100)),'')
  assert.match(publishingWarning('é'.repeat(101)),/100/)
})
test('measured headlines fit on at most two lines without losing content',()=>{
  for(const topic of ['Preface & Introduction','A'.repeat(140),'α β γ δ ε ζ η θ ι κ λ μ','Chapter 27: Additional C99 Support for Mathematics']) {
    const measure=s=>s.length*56
    const {lines,size}=fitTopic(topic,380,64,measure)
    assert.equal(lines.join(' '),topic)
    assert.ok(lines.length<=2 && size>0)
    assert.ok(lines.every(line=>measure(line)*size/100<=380.001))
  }
})

test('generated headings remove extra spacing and repeated chapter labels without breaking typing', () => {
  const raw = '  Chapter  1 : Chapter 1:Intro\u00adducing   C '
  const project = {video:{playlistTitle:' C  Programming \u00a0: A   Modern Approach ',number:2},brief:{topic:raw},content:{}}
  const next = withTopic(project,raw)
  assert.equal(next.brief.topic,raw)
  assert.equal(heading(next).topic, 'Chapter 1: Introducing C')
  assert.equal(next.content.selectedTitle,'C Programming: A Modern Approach | 02 – Chapter 1: Introducing C')
  assert.equal(cleanTopic('C++   std::vector  at 10:30'), 'C++ std::vector at 10:30')
  assert.match(publishingWarning('C | 02 – Chapter 1:'), /topic/)
})

test('poster colors follow video, playlist, then automatic defaults', () => {
  assert.equal(new Set(schemes.map(([bg]) => bg)).size, themeNames.length)
  themeNames.forEach((name,index) => assert.equal(themeFor('purple',name,-1),index))
  assert.equal(themeFor('purple', 'teal', 0),0)
  assert.equal(themeFor('purple'),1)
  assert.equal(themeFor(''),2)
})

test('review hints identify suspicious text without changing technical terms', () => {
  assert.match(copyReview('Chapter 1: P o i n t e r s', ''), /spaced/)
  assert.match(copyReview('Rust', 'Working through the the examples.'), /repeated/)
  assert.equal(copyReview('C Programming: A Modern Approach | 02 – Chapter 1: Introducing C', 'I’m reading Chapter 1.'), '')
  assert.equal(cleanTopic('C++ std::vector at 10:30 https://docs.test/a:b'), 'C++ std::vector at 10:30 https://docs.test/a:b')
})
