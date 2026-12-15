import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fitTopic, heading, publishingWarning, withTopic, youtubeTitle} from '../src/publishing.ts'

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
