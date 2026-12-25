import { expect, it } from 'vitest';
import { lookSchema } from './look';

it('keeps a caption style from before the text could be chosen', () => {
  const caption = { size: 'large', position: 'top', font: 'serif' };
  expect(lookSchema.parse({ theme: 'dark', caption })).toEqual({
    theme: 'dark',
    caption: { ...caption, content: 'translation' },
  });
});
