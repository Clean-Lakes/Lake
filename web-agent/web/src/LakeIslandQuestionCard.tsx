import {useEffect, useRef, useState} from 'react';
import {api, readableError} from './api';
import {Glyph} from './Icons';
import type {IslandQuestionTarget} from './lakeIslandStage';
import {PilotChoiceQuestion} from './PilotChoiceQuestion';
import {chooseAnswer, questionAnswer, questionOptions, recordQuestionAnswer} from './questionState';
import {SuperRoleAvatar} from './SuperRoleAvatar';

/** Restraint-first in-island decision card triggered automatically when user input is requested. */
export function LakeIslandQuestionCard({
  target,
  pendingCount = 1,
  connected = true,
  showIcon = true,
  onAnswered,
  onClose,
}: {
  target: IslandQuestionTarget;
  pendingCount?: number;
  connected?: boolean;
  showIcon?: boolean;
  onAnswered: () => Promise<unknown>;
  onClose: () => void;
}) {
  const {request, author} = target;
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [text, setText] = useState<Record<string, string>>({});
  const [other, setOther] = useState<Record<string, boolean>>({});
  const [committed, setCommitted] = useState<Record<string, string[]>>({});
  const [index, setIndex] = useState(0);
  const [confirmedLabel, setConfirmedLabel] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  useEffect(() => {
    setSelected({});
    setText({});
    setOther({});
    setCommitted({});
    setIndex(0);
    setConfirmedLabel(undefined);
    setBusy(false);
    setError('');
    submitting.current = false;
  }, [target.key]);

  const question = request.questions[index];
  const options = question ? questionOptions(question) : [];
  const totalQuestions = request.questions.length;
  const singleQuick = !request.pilot && totalQuestions === 1 && !!question && !question.multi_select;

  const submitAnswers = async (answers: Record<string, string[]>) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      await api.aiOperation(target.sessionId, 'questionReply', {id: request.id, answers});
      await onAnswered();
    } catch (err) {
      submitting.current = false;
      setBusy(false);
      setConfirmedLabel(undefined);
      setError(readableError(err));
    }
  };

  useEffect(() => {
    if (!singleQuick || !question || !connected || busy || confirmedLabel !== undefined) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
      const numeric = Number(event.key);
      if (!Number.isInteger(numeric) || numeric < 1 || numeric > Math.min(9, options.length)) return;
      const picked = options[numeric - 1];
      if (!picked) return;
      event.preventDefault();
      setConfirmedLabel(picked.label);
      void submitAnswers({[question.id]: [picked.label]});
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const actorName = author?.name ?? 'Lake';
  const countBadge = pendingCount > 1 ? ` · 待答 ${pendingCount} 项` : totalQuestions > 1 ? ` · ${index + 1}/${totalQuestions}` : '';
  const subtitle = target.taskTitle ? `需要你选择${countBadge} · ${target.taskTitle}` : `需要你选择${countBadge}`;

  if (request.pilot) {
    return <div className="lake-island-question" data-pilot-choice="true">
      <header className="lake-island-drawer-head">
        <div className="lake-island-drawer-identity">
          {(target.isSpecialist || showIcon) && <span className="lake-island-drawer-icon" aria-hidden="true">
            <SuperRoleAvatar roleId={author?.roleId} name={actorName} avatarId={author?.avatarId} pilot={!target.isSpecialist} size={20} motion="still"/>
          </span>}
          <div className="lake-island-drawer-titles">
            <strong>{actorName}</strong>
            <small>{subtitle}</small>
          </div>
        </div>
        <button type="button" className="lake-island-collapse-pill" onClick={onClose}>收起</button>
      </header>
      <div className="lake-island-question-pilot">
        <PilotChoiceQuestion session={target.sessionId} request={request} refresh={onAnswered}/>
      </div>
    </div>;
  }

  if (!question) return null;

  const isCustom = !!other[question.id] || options.length === 0;
  const currentSelected = selected[question.id] ?? [];
  const currentText = text[question.id] ?? '';
  const values = questionAnswer(question, currentSelected, currentText, isCustom);
  const last = index === totalQuestions - 1;
  const disabled = !connected || busy || confirmedLabel !== undefined;

  const pickSingle = (label: string) => {
    if (disabled) return;
    setConfirmedLabel(label);
    void submitAnswers({[question.id]: [label]});
  };

  const advance = (skip = false) => {
    if (disabled || (!skip && !values.length)) return;
    const next = recordQuestionAnswer(committed, question.id, skip ? [] : values);
    setCommitted(next);
    if (skip) {
      setSelected(prev => ({...prev, [question.id]: []}));
      setText(prev => ({...prev, [question.id]: ''}));
      setOther(prev => ({...prev, [question.id]: false}));
    }
    if (last) {
      setConfirmedLabel(skip ? '__skip__' : values[0] ?? '__submitted__');
      void submitAnswers(next);
    } else {
      setIndex(index + 1);
    }
  };

  const submitCustom = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = currentText.trim();
    if (!trimmed || disabled) return;
    if (singleQuick) {
      setConfirmedLabel(trimmed);
      void submitAnswers({[question.id]: [trimmed]});
      return;
    }
    const next = recordQuestionAnswer(committed, question.id, questionAnswer(question, currentSelected, trimmed, true));
    setCommitted(next);
    if (last) {
      setConfirmedLabel(trimmed);
      void submitAnswers(next);
    } else {
      setIndex(index + 1);
    }
  };

  return <div className="lake-island-question" aria-label="岛内快速选择" aria-busy={busy}>
    <header className="lake-island-drawer-head">
      <div className="lake-island-drawer-identity">
        {(target.isSpecialist || showIcon) && <span className="lake-island-drawer-icon" aria-hidden="true">
          <SuperRoleAvatar roleId={author?.roleId} name={actorName} avatarId={author?.avatarId} pilot={!target.isSpecialist} size={20} motion="still"/>
        </span>}
        <div className="lake-island-drawer-titles">
          <strong>{actorName}</strong>
          <small>{confirmedLabel !== undefined ? '已确认 · 正在交回执行…' : subtitle}</small>
        </div>
      </div>
      <button type="button" className="lake-island-collapse-pill" onClick={onClose}>收起</button>
    </header>

    <div className="lake-island-question-body">
      <p className="lake-island-question-title">
        {question.title}
        {question.multi_select ? <small>（可多选）</small> : null}
      </p>
      {question.reason && <p className="lake-island-question-reason">{question.reason}</p>}

      {options.length > 0 && <div className="lake-island-question-options" role={question.multi_select ? 'group' : 'radiogroup'} aria-label={question.title}>
        {options.map((option, idx) => {
          const isPicked = confirmedLabel !== undefined
            ? confirmedLabel === option.label
            : currentSelected.includes(option.label) && (!isCustom || !!question.multi_select);
          const dimmed = confirmedLabel !== undefined && !isPicked;
          return <button
            key={option.label}
            type="button"
            className="lake-island-question-option"
            data-selected={isPicked || undefined}
            data-dimmed={dimmed || undefined}
            disabled={disabled}
            onClick={() => {
              if (singleQuick) {
                pickSingle(option.label);
                return;
              }
              setSelected(prev => ({...prev, [question.id]: chooseAnswer(question, prev[question.id] ?? [], option.label)}));
              if (!question.multi_select) setOther(prev => ({...prev, [question.id]: false}));
            }}
          >
            <span className="lake-island-question-key" aria-hidden="true">
              {isPicked ? <Glyph name="check" size={12}/> : idx + 1}
            </span>
            <span className="lake-island-question-copy">
              <strong>{option.label}</strong>
              {(confirmedLabel !== undefined && isPicked)
                ? <small>已确认，正在继续…</small>
                : option.description && <small>{option.description}</small>}
            </span>
            {option.recommended && !isPicked && <span className="lake-island-question-tag">推荐</span>}
          </button>;
        })}
      </div>}

      {confirmedLabel === undefined && <form className="lake-island-question-custom" onSubmit={submitCustom}>
        <input
          type="text"
          maxLength={4000}
          disabled={!connected || busy}
          aria-label={`${question.title}：自定义回复`}
          placeholder={options.length ? '或输入其他要求，回车发送…' : '输入你的回复，回车发送…'}
          value={currentText}
          onFocus={() => setOther(prev => ({...prev, [question.id]: true}))}
          onChange={event => {
            setText(prev => ({...prev, [question.id]: event.target.value}));
            setOther(prev => ({...prev, [question.id]: true}));
          }}
        />
        <button type="submit" className="lake-island-question-send" disabled={!connected || busy || !currentText.trim()}>发送</button>
      </form>}

      {error && <p className="lake-island-question-error" role="alert">{error}</p>}

      {!singleQuick && confirmedLabel === undefined && <footer className="lake-island-question-footer">
        <div className="lake-island-question-footer-left">
          {index > 0 && <button type="button" className="lake-island-secondary-pill" disabled={disabled} onClick={() => setIndex(index - 1)}>上一题</button>}
          <button type="button" className="lake-island-secondary-pill" disabled={disabled} onClick={() => advance(true)}>跳过</button>
        </div>
        <button type="button" className="lake-island-question-submit" disabled={disabled || !values.length} onClick={() => advance(false)}>
          {busy ? '提交中…' : last ? '确认并继续' : '下一题'}
        </button>
      </footer>}
    </div>
  </div>;
}
