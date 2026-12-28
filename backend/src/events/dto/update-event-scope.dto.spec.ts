import { validate } from 'class-validator';
import { UpdateEventScopeDto } from './update-event-scope.dto';

describe('UpdateEventScopeDto ministry', () => {
  it('accepts null ministry so General can clear the field', async () => {
    const dto = Object.assign(new UpdateEventScopeDto(), { ministry: null });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('accepts an empty string ministry', async () => {
    const dto = Object.assign(new UpdateEventScopeDto(), { ministry: '' });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('accepts a ministry name', async () => {
    const dto = Object.assign(new UpdateEventScopeDto(), { ministry: 'Youth Ministry' });
    expect(await validate(dto)).toHaveLength(0);
  });
});
