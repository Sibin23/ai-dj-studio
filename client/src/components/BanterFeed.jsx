import React from 'react';

function citationLabel(source) {
  return `Timeline #${source.timelineIndex + 1} · ${(source.type || 'event').replace(/_/g, ' ')}`;
}

export default function BanterFeed({ announcement, messages, sourceEvents }) {
  return (
    <div className="banter-feed">
      {announcement && <article className="ai-banter">
        <p>{announcement}</p>
        {sourceEvents.length > 0 && <ul className="citation-list">
          {sourceEvents.map((source) => <li key={`${source.timelineIndex}-${source.type}`}>
            <span>{citationLabel(source)}</span>
            <small>{source.excerpt}</small>
          </li>)}
        </ul>}
      </article>}
      <div aria-live="polite" className="chat-messages">
        {messages.map((entry, index) => <p key={entry.messageId || `${index}-${entry.message}`}>
          <strong>{entry.sender?.displayName || 'Listener'}:</strong> {entry.message}
        </p>)}
        {!messages.length && !announcement && <p className="empty-state">Say hello to the room.</p>}
      </div>
    </div>
  );
}
