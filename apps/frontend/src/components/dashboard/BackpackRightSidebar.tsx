import React from 'react';
import { Calendar, Newspaper, ExternalLink } from 'lucide-react';

interface CalendarEvent {
  country: string;
  title: string;
  prev: string;
  est: string;
  act: string;
  date: string;
  time: string;
}

interface NewsItem {
  source: string;
  timeAgo: string;
  title: string;
  url?: string;
}

const CALENDAR_EVENTS: CalendarEvent[] = [
  {
    country: 'US',
    title: 'NY Empire State Manufacturing...',
    prev: '25.5',
    est: '10',
    act: '—',
    date: 'Nov 16',
    time: '7:00 PM',
  },
  {
    country: 'CN',
    title: 'Unemployment Rate (Oct)',
    prev: '5.2%',
    est: '5.2%',
    act: '—',
    date: 'Nov 16',
    time: '7:30 AM',
  },
  {
    country: 'CN',
    title: 'Industrial Production YoY (Oct)',
    prev: '5.5%',
    est: '5.3%',
    act: '—',
    date: 'Nov 16',
    time: '7:30 AM',
  },
  {
    country: 'CN',
    title: 'Retail Sales YoY (Oct)',
    prev: '1.1%',
    est: '0.8%',
    act: '—',
    date: 'Nov 16',
    time: '7:30 AM',
  },
  {
    country: 'JP',
    title: 'GDP Growth Rate QoQ (Q3)',
    prev: '0.4%',
    est: '0.1%',
    act: '—',
    date: 'Nov 16',
    time: '5:20 AM',
  },
  {
    country: 'CA',
    title: 'Common CPI YoY (Oct)',
    prev: '2.4%',
    est: '2.5%',
    act: '—',
    date: 'Nov 16',
    time: '7:00 PM',
  },
];

const MARKET_NEWS: NewsItem[] = [
  {
    source: 'WSJ',
    timeAgo: '8h ago',
    title:
      "Shoppers' complaints about food prices could soon grow louder, as surging energy costs and supply-chain delays are elevating costs for producers: 'The worst is yet to come'",
  },
  {
    source: 'CNBC',
    timeAgo: '12h ago',
    title: 'AI risks are the biggest threat to the financial system, Fed survey finds',
  },
  {
    source: 'WSJ',
    timeAgo: '12h ago',
    title: 'U.S. Stocks Mixed on Nvidia Fallout Fears',
  },
  {
    source: 'CNBC',
    timeAgo: '13h ago',
    title: "Hassett denies report he's leaving White House: 'Not true'",
  },
  {
    source: 'Reuters',
    timeAgo: '9h ago',
    title: "Fed's Jefferson says he is taking his policy cues from inflation",
  },
  {
    source: 'Market Watch',
    timeAgo: '14h ago',
    title: 'Budget airlines are going upscale with first-class seats and faster wifi',
  },
];

export const BackpackRightSidebar: React.FC = () => {
  return (
    <aside className="w-full xl:w-80 flex flex-col gap-6 select-none">
      {/* 1. Macro Calendar Section */}
      <div className="flex flex-col">
        <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/10">
          <div className="flex items-center gap-2 text-xs font-semibold text-white uppercase tracking-wider">
            <Calendar className="w-3.5 h-3.5 text-zinc-400" />
            <span>Economic Calendar</span>
          </div>
          <span className="text-[11px] text-[#8e8e8e]">EST</span>
        </div>

        <div className="flex flex-col divide-y divide-white/5">
          {CALENDAR_EVENTS.map((item, idx) => (
            <div
              key={idx}
              className="py-2.5 flex items-start justify-between gap-2 hover:bg-white/[0.02] transition-colors rounded px-1"
            >
              <div className="flex items-start gap-2 min-w-0">
                <span className="text-[11px] font-bold text-zinc-300 bg-white/10 px-1.5 py-0.5 rounded">
                  {item.country}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white truncate">{item.title}</div>
                  <div className="text-[10px] text-[#8e8e8e] mt-0.5">
                    Prev <span className="text-zinc-300">{item.prev}</span> · Est{' '}
                    <span className="text-zinc-300">{item.est}</span> · Act{' '}
                    <span className="text-zinc-400">{item.act}</span>
                  </div>
                </div>
              </div>

              <div className="text-right flex-shrink-0">
                <div className="text-[11px] text-zinc-400">{item.date}</div>
                <div className="text-[10px] text-[#8e8e8e]">{item.time}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 2. Market News Section */}
      <div className="flex flex-col">
        <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/10">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Newspaper className="w-4 h-4 text-zinc-400" />
            <span>Market News</span>
          </div>
        </div>

        <div className="flex flex-col divide-y divide-white/5">
          {MARKET_NEWS.map((news, idx) => (
            <article
              key={idx}
              className="py-3 flex flex-col gap-1.5 hover:bg-white/[0.02] transition-colors rounded px-1 cursor-pointer group"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-zinc-400 group-hover:text-zinc-200 transition-colors">
                  {news.source}
                </span>
                <span className="text-[#8e8e8e]">{news.timeAgo}</span>
              </div>
              <p className="text-xs text-zinc-200 leading-snug group-hover:text-white transition-colors">
                {news.title}
              </p>
            </article>
          ))}
        </div>
      </div>
    </aside>
  );
};
