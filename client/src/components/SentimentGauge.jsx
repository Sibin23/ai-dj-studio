import React, { useEffect, useState } from 'react';

export default function SentimentGauge({ sentiment }) {
  const [now, setNow] = useState(Date.now());
  const counts = sentiment?.counts || { positive: 0, neutral: 0, negative: 0 };
  const percentages = sentiment?.percentages || { positive: 0, neutral: 0, negative: 0 };
  const profile = sentiment?.mixProfile;
  const active = profile?.active && (!profile.expiresAt || profile.expiresAt > now);
  const score = Number(sentiment?.score || 0);

  useEffect(() => {
    if (!profile?.expiresAt) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [profile?.expiresAt]);

  return (
    <section className="panel sentiment-panel" aria-label="Lounge sentiment">
      <div className="panel-heading">
        <div><p className="eyebrow">ROOM ENERGY</p><h2>Sentiment</h2></div>
        <span className={`sentiment-score ${score > 0 ? 'positive' : score < 0 ? 'negative' : ''}`}>
          {score > 0 ? '+' : ''}{score.toFixed(2)}
        </span>
      </div>
      <div className="sentiment-bars" aria-label={`${sentiment?.totalMessages || 0} messages in the rolling window`}>
        {['positive', 'neutral', 'negative'].map((polarity) => (
          <div className="sentiment-row" key={polarity}>
            <span>{polarity}</span>
            <div className="sentiment-track"><i className={`sentiment-fill ${polarity}`} style={{ width: `${percentages[polarity]}%` }} /></div>
            <small>{counts[polarity]}</small>
          </div>
        ))}
      </div>
      <p className="sentiment-profile">
        {active
          ? `${profile.polarity} burst · favoring ${profile.energyDirection} energy and ${profile.tempoDirection} tempo`
          : `${sentiment?.totalMessages || 0} recent messages · neutral mix weighting`}
      </p>
      {sentiment?.toneBurst && <p className="tone-burst" aria-live="polite">
        Tone shift: {sentiment.toneBurst.polarity} ({Math.round(sentiment.toneBurst.ratio * 100)}% of recent messages)
      </p>}
    </section>
  );
}
