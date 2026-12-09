import type {ComponentProps, FormEventHandler, ReactNode, Ref, RefObject, UIEventHandler} from 'react';
import {ComposerSurface} from './ComposerSurface';
import {ConversationLatest} from './ConversationLatest';
import {Glyph} from './Icons';
import {PilotActiveSpecialists} from './PilotActiveSpecialists';
import {PilotHeaderState} from './PilotHeaderState';
import {SessionLoading} from './SessionLoading';
import type {WorkbenchIslandHeaderControls} from './WorkbenchIsland';
import {AssistantHomeScreen,type AssistantHomeStart} from './components/assistant-home';

type ConversationHeaderProps = {
  title?: string;
  titleHint?: string;
  avatar?: ReactNode;
  identityDetail?: ReactNode;
  projectCrumb?: ReactNode;
  navigation?: ReactNode;
  activity?: ReactNode;
  glass?: boolean;
  tone?: string;
  stage?: string;
  sessionId?: string;
  chatGroup?: boolean;
  state?: ComponentProps<typeof PilotHeaderState>;
  roster?: Omit<ComponentProps<typeof PilotActiveSpecialists>, 'popover'>;
  controls?: WorkbenchIslandHeaderControls;
};

export function ConversationHeader({
  title, titleHint=title, avatar, identityDetail, projectCrumb, navigation, activity, glass, tone, stage,
  sessionId, chatGroup, state, roster, controls,
}: ConversationHeaderProps) {
  const showRoster=roster?.visible!==false&&!!roster?.participants.length;
  const hasPilot=!!(state?.model||state?.mode);
  return <header className={`workspace-header${hasPilot?' has-pilot-island':''}${state?.mode&&!state.model?' has-pilot-mode':''}`}
    data-pilot-island-tone={tone} data-lake-island-stage={stage} data-chat-group={chatGroup||undefined} inert={controls?.expanded}>
    {glass&&<span className="workspace-header-glass" aria-hidden="true"/>}
    {activity}
    {navigation}
    <div className={`breadcrumbs${showRoster?' has-pilot-participants':''}`}>
      {projectCrumb}
      <strong>{avatar}<span className="crumb-title" title={titleHint}>{title}</span>{identityDetail}</strong>
      {roster&&<PilotActiveSpecialists key={sessionId} {...roster} popover={controls?.specialists}/>}
    </div>
    {state&&<PilotHeaderState key={sessionId} {...state}/>}
  </header>;
}

export function ConversationPane({
  backdrop, pending=false, instantEntrance=false, specialistTasks=false, assistantHome=false, viewRef, conversationRef, onScroll, content, dock, inspector,
}: {
  backdrop?: boolean;
  pending?: boolean;
  instantEntrance?: boolean;
  specialistTasks?: boolean;
  assistantHome?: boolean;
  viewRef?: Ref<HTMLDivElement>;
  conversationRef?: Ref<HTMLElement>;
  onScroll?: UIEventHandler<HTMLElement>;
  content: ReactNode;
  dock?: ReactNode;
  inspector?: ReactNode;
}) {
  return <div className={`session-layout${specialistTasks?' is-specialist-tasks':''}`}>
    <div className="session-view" data-assistant-home={assistantHome||undefined} ref={viewRef}>
      {backdrop&&<span className="conversation-header-backdrop" aria-hidden="true"/>}
      <div className="conversation-stage" aria-busy={pending} data-instant-entrance={instantEntrance||undefined}>
        {pending&&<SessionLoading/>}
        <section id="session-view-panel" ref={conversationRef} tabIndex={-1}
          className={`conversation${pending?' is-entering':''}`} inert={pending||assistantHome} onScroll={onScroll}
          aria-label={specialistTasks?'专员任务':'会话记录'}>
          {content}
        </section>
      </div>
      {dock}
    </div>
    {inspector}
  </div>;
}

export function ConversationDock({conversation, onLatest, latestKey, assistantHome, children}: {
  conversation: RefObject<HTMLElement|null>;
  onLatest?: ()=>void;
  latestKey?: string;
  assistantHome?: AssistantHomeStart;
  children: ReactNode;
}) {
  return <AssistantHomeScreen sessionKey={latestKey} start={assistantHome}>
    {onLatest&&!assistantHome&&<ConversationLatest key={latestKey} container={conversation} onJump={onLatest}/>}
    {children}
  </AssistantHomeScreen>;
}

type ConversationComposerProps = Omit<ComponentProps<typeof ComposerSurface>, 'children'> & {
  onSubmit: FormEventHandler<HTMLFormElement>;
  beforeSurface?: ReactNode;
  beforeInput?: ReactNode;
  input: ReactNode;
  toolbar?: ReactNode;
  status?: ReactNode;
  sendActions: ReactNode;
  running?: boolean;
};

export function ConversationComposer({
  onSubmit, beforeSurface, beforeInput, input, toolbar, status, sendActions, running, ...surface
}: ConversationComposerProps) {
  return <form className="composer" onSubmit={onSubmit}>
    <label htmlFor="message-input" className="visually-hidden">给 Lake 的消息</label>
    {beforeSurface}
    <ComposerSurface {...surface}>
      {beforeInput}
      <div className="composer-body">{input}</div>
      <div className="composer-foot" data-running={running||undefined}>
        {toolbar}
        <div className="composer-foot-actions">
          {status&&<div className="composer-status">{status}</div>}
          <div className="composer-send-actions">{sendActions}</div>
        </div>
      </div>
    </ComposerSurface>
  </form>;
}

export function ConversationSendButton({label, title=label, glyph='up', sending=false, ready=false, disabled}: {
  label: string;
  title?: string;
  glyph?: ComponentProps<typeof Glyph>['name'];
  sending?: boolean;
  ready?: boolean;
  disabled?: boolean;
}) {
  return <button type="submit" className="send-button" data-sending={sending||undefined} data-send-ready={ready||undefined}
    aria-label={label} aria-busy={sending} title={title} disabled={disabled}><Glyph name={glyph} size={16}/></button>;
}
