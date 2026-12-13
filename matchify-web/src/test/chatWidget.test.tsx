// The chat assistant widget and the Support page, in demo mode (no backend) with the service mocked where a test needs
// a particular answer. Nothing here reaches a server or a language model.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { aiService } from '@/services/aiService';
import { ApiRequestError } from '@/services/api';
import type { AssistantMessage, AssistantReply, SupportTicket } from '@/types';

const WAIT = { timeout: 8000 };
afterEach(() => vi.restoreAllMocks());

const now = () => new Date().toISOString();
const msg = (id: string, sender: AssistantMessage['sender'], text: string, extra: Partial<AssistantMessage> = {}): AssistantMessage => ({ id, sender, text, createdAt: now(), ...extra });
const reply = (messages: AssistantMessage[]): AssistantReply => ({ conversationId: '11', messages, intent: null, route: 'script' });

async function openChat(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Open the Matchify assistant' }, WAIT));
  return screen.findByRole('dialog', { name: 'Matchify assistant' });
}

describe('chat widget', () => {
  it('opens with the welcome message and suggested questions, and closes with Escape', async () => {
    vi.spyOn(aiService, 'conversation').mockResolvedValue({ conversationId: null, messages: [] });
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/dashboard');
    const chat = await openChat(user);
    expect(await within(chat).findByText(/Hi Ahmed! I’m Matchify AI Assistant\. I can help you with sports, ground bookings/, {}, WAIT)).toBeTruthy();
    for (const q of ['How do I book a ground?', 'Explain Matchify’s AI features.', 'Tell me about futsal rules.', 'What is my reliability score?', 'I need help with a booking.']) {
      expect(within(chat).getByRole('button', { name: q })).toBeTruthy();
    }
    expect(within(chat).queryByRole('button', { name: 'Clear conversation' })).toBeNull(); // nothing to clear yet
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Matchify assistant' })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open the Matchify assistant' }));
  });

  it('sends with Enter, shows typing while waiting, then the answer', async () => {
    vi.spyOn(aiService, 'conversation').mockResolvedValue({ conversationId: null, messages: [] });
    let answer!: (r: AssistantReply) => void;
    const ask = vi.spyOn(aiService, 'ask').mockReturnValue(new Promise((r) => (answer = r)));
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/dashboard');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'futsal ke rules kya hain{Enter}');
    expect(ask).toHaveBeenCalledWith('futsal ke rules kya hain', null);
    expect(await within(chat).findByText('Typing…')).toBeTruthy();
    answer(reply([msg('1', 'user', 'futsal ke rules kya hain'), msg('2', 'assistant', 'Futsal 5 players per team ke saath khela jata hai.')]));
    expect(await within(chat).findByText('Futsal 5 players per team ke saath khela jata hai.')).toBeTruthy();
    await waitFor(() => expect(within(chat).queryByText('Typing…')).toBeNull());
    // Text direction follows the text: Roman Urdu is left to right (Urdu right to left: see assistantIntegration.test).
    expect(within(chat).getByText('Futsal 5 players per team ke saath khela jata hai.').closest('p')?.getAttribute('dir')).toBe('ltr');
    // The next message continues the same conversation.
    ask.mockResolvedValue(reply([msg('3', 'user', 'aur cricket?'), msg('4', 'assistant', 'Cricket mein 11 players hote hain.')]));
    await user.type(within(chat).getByLabelText('Message'), 'aur cricket?{Enter}');
    expect(ask).toHaveBeenLastCalledWith('aur cricket?', '11');
  });

  it('shows the earlier conversation when reopened', async () => {
    vi.spyOn(aiService, 'conversation').mockResolvedValue({ conversationId: '5', messages: [msg('1', 'user', 'my bookings'), msg('2', 'assistant', 'You have 1 upcoming booking: Arena, Friday 7 PM.', { route: 'script' })] });
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/dashboard');
    const chat = await openChat(user);
    expect(await within(chat).findByText('You have 1 upcoming booking: Arena, Friday 7 PM.', {}, WAIT)).toBeTruthy();
    expect(within(chat).getByRole('button', { name: 'Helpful' })).toBeTruthy();
  });

  it('keeps the message and says so when sending fails', async () => {
    vi.spyOn(aiService, 'conversation').mockResolvedValue({ conversationId: null, messages: [] });
    vi.spyOn(aiService, 'ask').mockRejectedValue(new ApiRequestError('You’re sending messages very quickly. Wait a few minutes and try again.', 429));
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/dashboard');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'hello{Enter}');
    expect((await within(chat).findByRole('alert')).textContent).toMatch(/sending messages very quickly/);
    expect((within(chat).getByLabelText('Message') as HTMLInputElement).value).toBe('hello');
  });

  it('clears the conversation after asking first', async () => {
    vi.spyOn(aiService, 'conversation').mockResolvedValue({ conversationId: '5', messages: [msg('1', 'user', 'hi'), msg('2', 'assistant', 'Hi! How can I help?')] });
    const clear = vi.spyOn(aiService, 'clearConversation').mockResolvedValue();
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/dashboard');
    const chat = await openChat(user);
    await within(chat).findByText('Hi! How can I help?', {}, WAIT);
    await user.click(within(chat).getByRole('button', { name: 'Clear conversation' }));
    const confirm = within(chat).getByRole('group', { name: 'Clear conversation?' });
    await user.click(within(confirm).getByRole('button', { name: 'Keep' }));
    expect(clear).not.toHaveBeenCalled();
    await user.click(within(chat).getByRole('button', { name: 'Clear conversation' }));
    await user.click(within(within(chat).getByRole('group', { name: 'Clear conversation?' })).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(clear).toHaveBeenCalledOnce());
    expect(within(chat).queryByText('Hi! How can I help?')).toBeNull();
    expect(within(chat).getByText(/I’m Matchify AI Assistant/)).toBeTruthy();
  });

  it('“Talk to a person” escalates and shows the confirmation the server stored', async () => {
    const conversation = vi.spyOn(aiService, 'conversation').mockResolvedValue({ conversationId: null, messages: [] });
    vi.spyOn(aiService, 'ask').mockResolvedValue(
      reply([
        msg('1', 'user', 'I want to talk to a real person'),
        msg('2', 'assistant', 'I can pass this to a person on our support team.', { actions: [{ label: 'Talk to a person', handoff: { category: 'other', priority: 'medium', escalate: true } }] }),
      ]),
    );
    const escalate = vi.spyOn(aiService, 'escalate').mockResolvedValue({ id: '31', category: 'booking', priority: 'medium', escalated: true, updated: false, reason: 'asked for a person' });
    const handoff = vi.spyOn(aiService, 'handoff');
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/dashboard');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'I want to talk to a real person{Enter}');
    await user.click(await within(chat).findByRole('button', { name: 'Talk to a person' }, WAIT));
    const form = within(chat).getByRole('form', { name: 'Contact support' });
    await user.selectOptions(within(form).getByLabelText('What’s it about?'), 'booking');
    await user.type(within(form).getByLabelText('What happened?'), 'Booking 452 shows paid but the owner says unpaid');
    conversation.mockResolvedValue({
      conversationId: '11',
      messages: [msg('9', 'assistant', 'Ticket #31 is waiting for a person on our support team (medium priority).', { route: 'handoff' })],
    });
    await user.click(within(form).getByRole('button', { name: 'Send to a person' }));
    await waitFor(() => expect(escalate).toHaveBeenCalledWith('11', 'booking', 'Booking 452 shows paid but the owner says unpaid'));
    expect(handoff).not.toHaveBeenCalled();
    expect(await within(chat).findByText(/Ticket #31 is waiting for a person/, {}, WAIT)).toBeTruthy();
    expect(within(chat).queryByRole('form', { name: 'Contact support' })).toBeNull();
  });

  it('shows the server’s reason when a ticket can’t be raised (one per conversation)', async () => {
    vi.spyOn(aiService, 'conversation').mockResolvedValue({
      conversationId: '11',
      messages: [msg('2', 'assistant', 'Sorry about that.', { actions: [{ label: 'Talk to support', handoff: { category: 'payment', priority: 'high' } }] })],
    });
    vi.spyOn(aiService, 'handoff').mockRejectedValue(new ApiRequestError('Ticket #30 for this conversation is already with our team.', 409));
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/dashboard');
    const chat = await openChat(user);
    await user.click(await within(chat).findByRole('button', { name: 'Talk to support' }, WAIT));
    await user.click(within(chat).getByRole('button', { name: 'Send to support' }));
    expect((await within(chat).findByRole('alert')).textContent).toBe('Ticket #30 for this conversation is already with our team.');
  });
});

describe('chat widget for visitors', () => {
  it('answers general questions, keeps the chat in this tab and asks to sign in for support', async () => {
    const guestAsk = vi.spyOn(aiService, 'askAsGuest').mockResolvedValueOnce({
      messages: [msg('g1', 'user', 'What is Matchify?'), msg('g2', 'assistant', 'Matchify helps you book sports grounds and find players.', { route: 'script' })],
      language: 'en',
      topic: { intent: 'platform_info' },
      route: 'script',
      intent: 'platform_info',
    });
    const ask = vi.spyOn(aiService, 'ask');
    const conversation = vi.spyOn(aiService, 'conversation');
    const user = userEvent.setup();
    const view = renderApp('/');
    let chat = await openChat(user);
    expect(within(chat).getByText(/sign in for your bookings/)).toBeTruthy();
    expect(within(chat).queryByRole('link', { name: 'Your support tickets' })).toBeNull();
    await user.click(within(chat).getByRole('button', { name: 'What is Matchify?' }));
    expect(await within(chat).findByText('Matchify helps you book sports grounds and find players.', {}, WAIT)).toBeTruthy();
    expect(guestAsk).toHaveBeenCalledWith('What is Matchify?', [], null, null);
    expect(within(chat).queryByRole('button', { name: 'Helpful' })).toBeNull(); // nothing stored, nothing to rate
    expect(ask).not.toHaveBeenCalled();
    expect(conversation).not.toHaveBeenCalled();

    // The follow-up sends the earlier turns, language and topic back (the server keeps nothing for visitors).
    guestAsk.mockResolvedValueOnce({
      messages: [msg('g3', 'user', 'my booking was charged twice'), msg('g4', 'assistant', 'Please sign in so our team can look at your booking.', { actions: [{ label: 'Talk to support', handoff: { category: 'payment', priority: 'high' } }] })],
      language: 'en',
      topic: { intent: 'complaint' },
      route: 'script',
      intent: 'complaint',
    });
    await user.type(within(chat).getByLabelText('Message'), 'my booking was charged twice{Enter}');
    await waitFor(() =>
      expect(guestAsk).toHaveBeenLastCalledWith(
        'my booking was charged twice',
        [
          { role: 'user', content: 'What is Matchify?' },
          { role: 'assistant', content: 'Matchify helps you book sports grounds and find players.' },
        ],
        'en',
        { intent: 'platform_info' },
      ),
    );
    expect(JSON.parse(sessionStorage.getItem('matchify_assistant_guest')!).messages).toHaveLength(4);

    // Reloading the page keeps the chat (same tab).
    view.unmount();
    renderApp('/');
    chat = await openChat(user);
    expect(await within(chat).findByText('Please sign in so our team can look at your booking.', {}, WAIT)).toBeTruthy();
    await user.click(within(chat).getByRole('button', { name: 'Talk to support' }));
    expect(await screen.findByRole('heading', { name: /sign in|welcome back|log in/i }, WAIT)).toBeTruthy();
  });

  it('clearing a visitor’s chat removes it from the browser', async () => {
    sessionStorage.setItem('matchify_assistant_guest', JSON.stringify({ messages: [msg('g1', 'user', 'hi'), msg('g2', 'assistant', 'Hello!')], language: 'en', topic: null }));
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    expect(await within(chat).findByText('Hello!', {}, WAIT)).toBeTruthy();
    await user.click(within(chat).getByRole('button', { name: 'Clear conversation' }));
    await user.click(within(within(chat).getByRole('group', { name: 'Clear conversation?' })).getByRole('button', { name: 'Clear' }));
    expect(within(chat).queryByText('Hello!')).toBeNull();
    expect(sessionStorage.getItem('matchify_assistant_guest')).toBeNull();
  });
});

describe('chat privacy when the person changes', () => {
  it('signing out removes the signed-in chat and any visitor chat kept in the tab; the next visitor starts fresh', async () => {
    // A visitor chat from before signing in (same tab), then a signed-in chat.
    sessionStorage.setItem('matchify_assistant_guest', JSON.stringify({ messages: [msg('g1', 'user', 'karachi futsal'), msg('g2', 'assistant', 'Approved venues (Futsal Karachi): …')], language: 'en', topic: { place: 'Karachi' } }));
    vi.spyOn(aiService, 'conversation').mockResolvedValue({ conversationId: '5', messages: [msg('1', 'user', 'my bookings'), msg('2', 'assistant', 'You have 1 upcoming booking: Arena, Friday 7 PM.', { route: 'script' })] });
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/settings');
    const chat = await openChat(user);
    expect(await within(chat).findByText('You have 1 upcoming booking: Arena, Friday 7 PM.', {}, WAIT)).toBeTruthy();
    expect(within(chat).queryByText(/Approved venues/)).toBeNull(); // the visitor chat isn't mixed into the account's
    await user.click(within(chat).getByRole('button', { name: 'Close the assistant' }));
    await user.click(screen.getByRole('button', { name: /Ahmed Khan/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Confirm Logout' })).getByRole('button', { name: 'Yes, Log Out' }));
    expect(await screen.findByRole('heading', { name: /sign in|welcome back|log in/i }, WAIT)).toBeTruthy();
    expect(sessionStorage.getItem('matchify_assistant_guest')).toBeNull();

    // The next person in this tab: a new chat, none of the earlier messages.
    cleanup();
    renderApp('/');
    const fresh = await openChat(user);
    expect(within(fresh).getByText(/I’m Matchify AI Assistant/)).toBeTruthy();
    expect(within(fresh).queryByText(/upcoming booking|Approved venues/)).toBeNull();
  });

  it('switching account shows only the new account’s conversation (loaded again from the server)', async () => {
    const conversation = vi
      .spyOn(aiService, 'conversation')
      .mockResolvedValueOnce({ conversationId: '5', messages: [msg('1', 'user', 'my bookings'), msg('2', 'assistant', 'You have 1 upcoming booking: Arena, Friday 7 PM.', { route: 'script' })] })
      .mockResolvedValue({ conversationId: null, messages: [] });
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/settings');
    let chat = await openChat(user);
    expect(await within(chat).findByText('You have 1 upcoming booking: Arena, Friday 7 PM.', {}, WAIT)).toBeTruthy();
    await user.click(within(chat).getByRole('button', { name: 'Close the assistant' }));
    await user.click(screen.getByRole('button', { name: /Ahmed Khan/ }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Team Captain' }));
    await screen.findByRole('button', { name: /Usman Malik/ }, WAIT);
    chat = await openChat(user);
    expect(await within(chat).findByText(/Hi Usman! I’m Matchify AI Assistant/, {}, WAIT)).toBeTruthy();
    expect(within(chat).queryByText(/upcoming booking/)).toBeNull();
    expect(conversation).toHaveBeenCalledTimes(2);
  });

  it('a late answer for the previous person is not shown or kept after they sign out', async () => {
    let answer!: (r: AssistantReply) => void;
    vi.spyOn(aiService, 'conversation').mockResolvedValue({ conversationId: null, messages: [] });
    vi.spyOn(aiService, 'ask').mockReturnValue(new Promise((r) => (answer = r)));
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/settings');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'my bookings{Enter}');
    expect(await within(chat).findByText('Typing…')).toBeTruthy();
    await user.click(within(chat).getByRole('button', { name: 'Close the assistant' }));
    await user.click(screen.getByRole('button', { name: /Ahmed Khan/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Confirm Logout' })).getByRole('button', { name: 'Yes, Log Out' }));
    await screen.findByRole('heading', { name: /sign in|welcome back|log in/i }, WAIT);
    answer(reply([msg('1', 'user', 'my bookings'), msg('2', 'assistant', 'You have 1 upcoming booking: Arena, Friday 7 PM.')]));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/upcoming booking/)).toBeNull();
    expect(sessionStorage.getItem('matchify_assistant_guest')).toBeNull();
  });
});

describe('support page', () => {
  const ticket = (over: Partial<SupportTicket>): SupportTicket => ({ id: '1', subject: 'Help', description: 'Help', category: 'other', status: 'open', priority: 'low', createdAt: now(), updatedAt: now(), ...over });

  it('players start a ticket; the priority comes from the server', async () => {
    const tickets = vi.spyOn(aiService, 'tickets').mockResolvedValue([]);
    const create = vi.spyOn(aiService, 'createTicket').mockResolvedValue({ id: '12', category: 'payment', priority: 'high', escalated: false, updated: false, reason: 'payment' });
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/support');
    await user.click(await screen.findByRole('button', { name: 'New ticket' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'New support ticket' });
    await user.selectOptions(within(dialog).getByLabelText('What’s it about?'), 'payment');
    await user.type(within(dialog).getByLabelText('Title'), 'Hi');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await within(dialog).findByText('Give the problem a short title (at least 5 characters).')).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText('Title'), ' - charged twice');
    await user.type(within(dialog).getByLabelText('What happened?'), 'I paid 4000 twice for booking 452.');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith({ category: 'payment', subject: 'Hi - charged twice', description: 'I paid 4000 twice for booking 452.' }));
    expect(await screen.findByText('Ticket #12 sent', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New support ticket' })).toBeNull());
    expect(tickets.mock.calls.length).toBeGreaterThan(1); // the list reloads
  });

  it('admins see critical and waiting-for-a-person tickets marked', async () => {
    vi.spyOn(aiService, 'tickets').mockResolvedValue([
      ticket({ id: '7', subject: 'Someone threatened me at the ground', category: 'safety', priority: 'critical', escalated: true, user: { id: '9', name: 'Zara Iqbal', email: 'z@x.pk' } }),
      ticket({ id: '8', subject: 'App slow', category: 'technical', priority: 'low' }),
    ]);
    signInAs('admin');
    renderApp('/support');
    const row = await screen.findByRole('button', { name: /#7 Someone threatened me/ }, WAIT);
    expect(within(row).getByText('critical')).toBeTruthy();
    expect(within(row).getByText('Needs a person')).toBeTruthy();
    expect(within(row).getByText(/Safety/)).toBeTruthy();
    const other = screen.getByRole('button', { name: /#8 App slow/ });
    expect(within(other).queryByText('Needs a person')).toBeNull();
    expect(within(other).getByText(/Technical/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New ticket' })).toBeNull();
  });
});
