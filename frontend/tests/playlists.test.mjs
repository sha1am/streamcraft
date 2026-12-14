import test from 'node:test'
import assert from 'node:assert/strict'
import { groupPlaylists, matchesEpisode } from '../src/playlists.ts'

const record = (id, parent, updatedAt = 0) => ({
  id, seriesParentId: parent, name: id, createdAt: 1, updatedAt,
  content: { selectedTitle: '' }, brief: { topic: id }, contentType: 'Livestream',
})

test('a legacy book and 28 episodes show as one playlist in plan order', () => {
  const ids = ['intro', ...Array.from({ length: 27 }, (_, i) => 'chapter ' + (i + 1))]
  const book = { ...record('book'), bookSeries: { episodes: ids.map(projectId => ({ projectId })) } }
  const episodes = ids.map((id, i) => record(id, 'book', i)).reverse()
  const lists = groupPlaylists([...episodes, book])
  assert.equal(lists.length, 1)
  assert.equal(lists[0].root, book)
  assert.equal(lists[0].updatedAt, 27)
  assert.deepEqual(lists[0].items.map(item => item.id), ids)
  assert.equal(lists[0].items.filter(item => matchesEpisode(item, 'Chapter 17')).length, 1)
})

test('custom playlists stay separate, keep insertion order and include empty parents', () => {
  const items = [record('b','first',2),record('a','first',10),record('c','second',1)]
  items[0].createdAt = 2
  const lists = groupPlaylists([...items,record('second'),record('empty'),record('first')])
  assert.deepEqual(lists.map(list => list.root.id), ['first','second','empty'])
  assert.deepEqual(lists.map(list => list.items.map(item => item.id)), [['a','b'],['c'],[]])
})

test('missing parent does not hide work', () => {
  assert.equal(groupPlaylists([record('episode','missing')])[0].root.id,'episode')
})
