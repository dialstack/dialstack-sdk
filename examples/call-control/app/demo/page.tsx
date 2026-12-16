'use client';

import { useEffect, useState } from 'react';
import { CallBoard } from '../board/CallBoard';
import { demoAccount } from '../board/demoSource';
import { keepBusy } from '../board/demoActivity';

/** The board on a simulated account that keeps taking calls: no key, no server, nothing sent. */
export default function DemoPage() {
  const [{ source, world }] = useState(demoAccount);
  useEffect(() => keepBusy(world), [world]);
  return (
    <main className="page">
      <CallBoard source={source} />
    </main>
  );
}
