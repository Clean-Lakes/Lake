import {createContext, useContext} from 'react';
import type {Message, SpecialistReplyAuthor} from '../../shared/contracts';
import {groupRouteBranch, type groupRoutes} from './groupRouting';
import {Glyph} from './Icons';

export type GroupRoutingControl = ReturnType<typeof groupRoutes> & {
  panelId: string;
  selectedSource?: string;
  onToggle: (sourceId: string, button: HTMLButtonElement) => void;
  onClose: () => void;
};

export const GroupRoutingContext = createContext<GroupRoutingControl | undefined>(undefined);

export function findGroupRouteTrigger(chat: HTMLElement, sourceId: string, opener?: HTMLButtonElement | null) {
  const usable = (button: HTMLButtonElement) => button.dataset.routeSource === sourceId &&
    chat.contains(button) && button.getClientRects().length > 0 && !button.closest('[inert]');
  return opener && usable(opener) ? opener
    : [...chat.querySelectorAll<HTMLButtonElement>('.group-routing-mark')].find(usable);
}

type RouteMarkSource = {message: Message} | {sourceId: string; author: SpecialistReplyAuthor};

export function useGroupRouteMark(source: RouteMarkSource) {
  return groupRouteMark(useContext(GroupRoutingContext), source);
}

export function groupRouteMark(control: GroupRoutingControl | undefined, source: RouteMarkSource) {
  if (!control) return null;
  const sourceId = 'message' in source ? control.replySources.get(source.message.id) : source.sourceId;
  const author = 'message' in source ? source.message.author : source.author;
  if (!sourceId || !author || !groupRouteBranch(control.routes.get(sourceId), author)) return null;
  const open = control.selectedSource === sourceId;
  const label = open ? '收起本次派单路由' : '展开本次派单路由';
  return <button type="button" className="group-routing-mark" data-route-source={sourceId}
    aria-label={label + ' · ' + author.name} title={label} aria-expanded={open} aria-controls={open ? control.panelId : undefined}
    onClick={event => control.onToggle(sourceId, event.currentTarget)}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !open || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      control.onClose();
    }}>
    <Glyph name="lakeWorkflow" size={14}/>
    <span key={open ? 'open' : 'closed'} className="group-routing-mark-dot" aria-hidden="true"/>
  </button>;
}
