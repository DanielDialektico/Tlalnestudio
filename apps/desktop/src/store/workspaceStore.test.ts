import { expect, it } from 'vitest';
import { currentLayout, useWorkspaceStore } from './workspaceStore';

const W = () => useWorkspaceStore.getState();
const height = () => currentLayout(W()).bottomHeight;

it('recuerda los cambios de cada espacio, los restablece y guarda espacios propios', () => {
  W().setLayout({ bottomHeight: 500 });
  W().select('audio');
  expect(height()).toBe(420);
  W().select('editing');
  expect(height()).toBe(500);
  W().saveAs('Mi mesa');
  W().setLayout({ bottomHeight: 250 });
  W().reset();
  expect(height()).toBe(500);
  const id = W().currentId;
  W().select('editing');
  expect(height()).toBe(325);
  W().setLayout({ bottomHeight: 380 });
  W().save();
  W().reset();
  expect(height()).toBe(380);
  W().remove('editing');
  expect(height()).toBe(325);
  W().remove(id);
  expect(W().workspaces).toHaveLength(5);
});
