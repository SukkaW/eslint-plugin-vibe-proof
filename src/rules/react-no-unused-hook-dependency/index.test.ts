import { dedent } from 'ts-dedent';
import mod from '.';
import { runTest } from '@test/run-test';

runTest({
  module: mod,
  valid: [
    // Direct usage in useEffect
    dedent`
      import { useEffect } from 'react';
      function Component({ userId }: { userId: string }) {
        useEffect(() => {
          fetch(\`/api/users/\${userId}\`);
        }, [userId]);
        return null;
      }
    `,
    // Empty dependency array
    dedent`
      import { useEffect } from 'react';
      function Component() {
        useEffect(() => {
          fetch('/api/init');
        }, []);
        return null;
      }
    `,
    // No dependency array
    dedent`
      import { useEffect } from 'react';
      function Component() {
        useEffect(() => {
          fetch('/api/init');
        });
        return null;
      }
    `,
    // Used in cleanup function and nested event handler
    dedent`
      import { useEffect } from 'react';
      function Component({ channelId, onMessage }: { channelId: string; onMessage: (msg: string) => void }) {
        useEffect(() => {
          const handler = (e: MessageEvent) => onMessage(String(e.data));
          window.addEventListener('message', handler);
          return () => {
            window.removeEventListener('message', handler);
            unsubscribe(channelId);
          };
        }, [channelId, onMessage]);
        return null;
      }
    `,
    // Used in async IIFE inside effect
    dedent`
      import { useEffect } from 'react';
      function Component({ id }: { id: string }) {
        useEffect(() => {
          (async () => {
            await fetch(\`/api/\${id}\`);
          })();
        }, [id]);
        return null;
      }
    `,
    // Used in useMemo, useCallback, useLayoutEffect, useInsertionEffect, useImperativeHandle
    dedent`
      import { useCallback, useImperativeHandle, useInsertionEffect, useLayoutEffect, useMemo } from 'react';
      function Component({ a, b, ref, style, el }: { a: number; b: number; ref: any; style: string; el: HTMLElement | null }) {
        const sum = useMemo(() => a + b, [a, b]);
        const getSum = useCallback(() => sum + a, [sum, a]);
        useLayoutEffect(() => {
          el?.focus();
        }, [el]);
        useInsertionEffect(() => {
          document.head.setAttribute('data-style', style);
        }, [style]);
        useImperativeHandle(ref, () => ({
          get: () => getSum()
        }), [getSum]);
        return null;
      }
    `,
    // React.useEffect / React.useMemo namespace calls
    dedent`
      import * as React from 'react';
      function Component({ id }: { id: string }) {
        React.useEffect(() => {
          console.log(id);
        }, [id]);
        const doubled = React.useMemo(() => id + id, [id]);
        return doubled;
      }
    `,
    // Custom effect/memo/callback hooks
    dedent`
      function Component({ url }: { url: string }) {
        useAbortableEffect((signal) => {
          fetch(url, { signal });
        }, [url]);
        useDeepCompareMemo(() => url.toUpperCase(), [url]);
        useDeepCompareCallback(() => fetch(url), [url]);
        return null;
      }
    `,
    // Member expression dependency used directly, with optional chaining, or deeper path
    dedent`
      import { useEffect } from 'react';
      function Component(props: { user?: { id: string; profile: { name: string } } }) {
        useEffect(() => {
          console.log(props.user!.profile.name);
        }, [props.user?.profile.name]);
        useEffect(() => {
          console.log(props.user?.profile.name);
        }, [props.user]);
        useEffect(() => {
          console.log(props);
        }, [props.user?.id]);
        return null;
      }
    `,
    // Member expression dependency accessed via destructuring
    dedent`
      import { useEffect } from 'react';
      function Component(props: { user: { id: string; name: string }; extra: number }) {
        useEffect(() => {
          const { user: { id }, ...rest } = props;
          console.log(id, rest);
        }, [props.user.id, props.extra]);
        return null;
      }
    `,
    // Array destructuring matching indexed dep
    dedent`
      import { useEffect } from 'react';
      function Component({ items }: { items: string[] }) {
        useEffect(() => {
          const [first, ...rest] = items;
          console.log(first, rest);
        }, [items[0], items[2]]);
        return null;
      }
    `,
    // Aliasing into local variable that is genuinely used
    dedent`
      import { useEffect } from 'react';
      function Component({ user }: { user: { id: string } }) {
        useEffect(() => {
          const current = user;
          fetch(\`/api/\${current.id}\`);
        }, [user.id]);
        return null;
      }
    `,
    // JSX component and prop usage inside useMemo
    dedent`
      import { useMemo } from 'react';
      function Component({ Comp, NS, value }: { Comp: any; NS: any; value: string }) {
        const a = useMemo(() => <Comp value={value} />, [Comp, value]);
        const b = useMemo(() => <NS.Sub />, [NS.Sub]);
        return [a, b];
      }
    `,
    // Used in plain local helper function called by effect
    dedent`
      import { useEffect } from 'react';
      function Component({ userId }: { userId: string }) {
        function fetchUser() {
          fetch(\`/api/users/\${userId}\`);
        }
        useEffect(() => {
          fetchUser();
        }, [userId]);
        return null;
      }
    `,
    // Complex dependency expression whose inner variable is used
    dedent`
      import { useEffect } from 'react';
      import { hash } from './utils';
      function Component({ filters, items, isOpen }: { filters: Record<string, string>; items: string[]; isOpen: boolean }) {
        useEffect(() => {
          console.log(filters, items, isOpen);
        }, [JSON.stringify(filters), items.join(','), Boolean(isOpen), hash(filters)]);
        return null;
      }
    `,
    // Dynamic property access in callback covers static property dep
    dedent`
      import { useEffect } from 'react';
      function Component({ obj, key }: { obj: Record<string, number>; key: string }) {
        useEffect(() => {
          console.log(obj[key]);
        }, [obj.foo, key]);
        return null;
      }
    `,
    // Mutating property of dep object uses the object; compound assignment reads property
    dedent`
      import { useEffect } from 'react';
      function Component({ obj }: { obj: { count: number } }) {
        useEffect(() => {
          obj.count = 1;
        }, [obj]);
        useEffect(() => {
          obj.count += 1;
        }, [obj.count]);
        return null;
      }
    `,
    // Non-inline callback is skipped
    dedent`
      import { useEffect } from 'react';
      function Component({ onMount }: { onMount: () => void }) {
        useEffect(onMount, [onMount]);
        return null;
      }
    `,
    // Non-hook or custom hook that is not Effect/Memo/Callback/ImperativeHandle
    dedent`
      function Component({ a, b }: { a: string; b: string }) {
        useKeyboardShortcuts(() => {
          save();
        }, [a, b]);
        return null;
      }
    `,
    // Spread element and non-array deps are skipped
    dedent`
      import { useEffect } from 'react';
      function Component({ deps }: { deps: unknown[] }) {
        useEffect(() => {
          run();
        }, deps);
        useEffect(() => {
          run();
        }, [...deps]);
        return null;
      }
    `,
    // Condition guard and logical short-circuit use the variable
    dedent`
      import { useEffect } from 'react';
      function Component({ enabled, ready }: { enabled: boolean; ready: boolean }) {
        useEffect(() => {
          if (enabled) {
            ready && start();
          }
        }, [enabled, ready]);
        return null;
      }
    `,
    // Two-hop local helper functions, ref assignment, outer variable assignment, local variable read, literals
    dedent`
      import { useEffect, useRef } from 'react';
      function Component({ id, value, localVal }: { id: string; value: number; localVal: string }) {
        const ref = useRef(0);
        let outer = 0;
        function step1() { step2(); }
        function step2() { fetch(\`/api/\${id}\`); }
        useEffect(() => {
          step1();
          ref.current = value;
          outer = value;
          let copy;
          copy = localVal;
          console.log(copy);
        }, [id, value, localVal, 1, 'literal', true]);
        return outer;
      }
    `
  ],
  invalid: [
    // Classic refreshKey / trigger pattern in useEffect
    {
      code: dedent`
        import { useEffect, useState } from 'react';
        function Component() {
          const [refreshKey, setRefreshKey] = useState(0);
          useEffect(() => {
            fetch('/api/data');
          }, [refreshKey]);
          return <button onClick={() => setRefreshKey((k) => k + 1)}>Reload</button>;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'refreshKey', hookName: 'useEffect' }
      }]
    },
    // Mixed used and unused dependencies in useEffect
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component({ url, version }: { url: string; version: number }) {
          useEffect(() => {
            fetch(url);
          }, [url, version]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'version', hookName: 'useEffect' }
      }]
    },
    // Unused member expression when sibling property of same object is used
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component(props: { url: string; refreshKey: number }) {
          useEffect(() => {
            fetch(props.url);
          }, [props.url, props.refreshKey]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'props.refreshKey', hookName: 'useEffect' }
      }]
    },
    // Unused member expression when sibling property is destructured
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component(props: { url: string; refreshKey: number }) {
          useEffect(() => {
            const { url } = props;
            fetch(url);
          }, [props.url, props.refreshKey]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'props.refreshKey', hookName: 'useEffect' }
      }]
    },
    // Destructured out of rest and never read
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component(props: { url: string; refreshKey: number }) {
          useEffect(() => {
            const { refreshKey, ...rest } = props;
            fetch(rest.url);
          }, [props.refreshKey]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'props.refreshKey', hookName: 'useEffect' }
      }]
    },
    // Watching array length without using length
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component({ messages }: { messages: string[] }) {
          useEffect(() => {
            window.scrollTo(0, document.body.scrollHeight);
          }, [messages.length]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'messages.length', hookName: 'useEffect' }
      }]
    },
    // Unused dependencies in useLayoutEffect, useInsertionEffect, custom use*Effect
    {
      code: dedent`
        import { useInsertionEffect, useLayoutEffect } from 'react';
        function Component({ key1, key2, key3 }: { key1: number; key2: number; key3: number }) {
          useLayoutEffect(() => {
            measure();
          }, [key1]);
          useInsertionEffect(() => {
            inject();
          }, [key2]);
          useAbortableEffect((signal) => {
            fetch('/api', { signal });
          }, [key3]);
          return null;
        }
      `,
      errors: [
        { messageId: 'unusedEffectDependency', data: { name: 'key1', hookName: 'useLayoutEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'key2', hookName: 'useInsertionEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'key3', hookName: 'useAbortableEffect' } }
      ]
    },
    // Unused dependencies in useMemo, useCallback, useImperativeHandle
    {
      code: dedent`
        import { useCallback, useImperativeHandle, useMemo } from 'react';
        function Component({ a, unused1, unused2, unused3, ref }: { a: number; unused1: number; unused2: number; unused3: number; ref: any }) {
          const val = useMemo(() => a * 2, [a, unused1]);
          const fn = useCallback(() => console.log(val), [val, unused2]);
          useImperativeHandle(ref, () => ({ run: fn }), [fn, unused3]);
          return null;
        }
      `,
      errors: [
        { messageId: 'unusedHookDependency', data: { name: 'unused1', hookName: 'useMemo' } },
        { messageId: 'unusedHookDependency', data: { name: 'unused2', hookName: 'useCallback' } },
        { messageId: 'unusedHookDependency', data: { name: 'unused3', hookName: 'useImperativeHandle' } }
      ]
    },
    // Shadowed variable inside callback does not count as using outer dep
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component({ id }: { id: string }) {
          useEffect(() => {
            const id = 'local';
            console.log(id);
          }, [id]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'id', hookName: 'useEffect' }
      }]
    },
    // Fake no-op usages: void dep, bare statement, unused alias, discarded sequence, pure coercion
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component({ k1, k2, k3, k4, k5, k6 }: { k1: number; k2: number; k3: number; k4: number; k5: number; k6: number }) {
          useEffect(() => {
            void k1;
            k2;
            const _ = k3;
            (k4, doWork());
            Boolean(k5);
            k6 + 1;
          }, [k1, k2, k3, k4, k5, k6]);
          return null;
        }
      `,
      errors: [
        { messageId: 'unusedEffectDependency', data: { name: 'k1', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'k2', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'k3', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'k4', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'k5', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'k6', hookName: 'useEffect' } }
      ]
    },
    // Type-only reference (`typeof dep`) is not a runtime usage
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component({ trigger }: { trigger: number }) {
          useEffect(() => {
            type T = typeof trigger;
            const x: T = 1;
            console.log(x);
          }, [trigger]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'trigger', hookName: 'useEffect' }
      }]
    },
    // Write-only assignment does not read the dependency
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component({ obj }: { obj: { flag: boolean } }) {
          let x = 0;
          useEffect(() => {
            x = 1;
            obj.flag = true;
          }, [x, obj.flag]);
          return null;
        }
      `,
      errors: [
        { messageId: 'unusedEffectDependency', data: { name: 'x', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'obj.flag', hookName: 'useEffect' } }
      ]
    },
    // Non-shorthand object property key is not a reference to the variable
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component({ trigger }: { trigger: number }) {
          useEffect(() => {
            send({ trigger: 1 });
          }, [trigger]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'trigger', hookName: 'useEffect' }
      }]
    },
    // Complex expression in dependency array containing an unused variable
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component({ url, refreshKey }: { url: string; refreshKey: number }) {
          useEffect(() => {
            fetch(url);
          }, [\`\${url}-\${refreshKey}\`]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'refreshKey', hookName: 'useEffect' }
      }]
    },
    // useEffectEvent should NOT excuse listing its closed-over variable in effect deps
    {
      code: dedent`
        import { useEffect, useEffectEvent } from 'react';
        function Component({ url, theme }: { url: string; theme: string }) {
          const onVisit = useEffectEvent((target: string) => {
            logVisit(target, theme);
          });
          useEffect(() => {
            onVisit(url);
          }, [url, theme]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'theme', hookName: 'useEffect' }
      }]
    },
    // Local helper function that does not use the dependency
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component({ refreshKey }: { refreshKey: number }) {
          function load() {
            fetch('/api/items');
          }
          useEffect(() => {
            load();
          }, [refreshKey]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'refreshKey', hookName: 'useEffect' }
      }]
    },
    // Type-only member query (`typeof props.trigger`), named FunctionExpression, catch/param shadowing
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component(props: { trigger: number; err: string; item: string; items: string[] }) {
          const { err, item, items } = props;
          useEffect(function onSync() {
            const x: typeof props.trigger = 1;
            console.log(x);
            try {
              items.forEach((item) => console.log(item));
            } catch (err) {
              console.log(err);
            }
          }, [props.trigger, err, item, items]);
          return null;
        }
      `,
      errors: [
        { messageId: 'unusedEffectDependency', data: { name: 'props.trigger', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'err', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'item', hookName: 'useEffect' } }
      ]
    },
    // Chained unused aliases, local variable write-only, empty destructuring, void member expression
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component({ a, b, obj, props }: { a: number; b: number; obj: { k: number }; props: { x: number } }) {
          useEffect(() => {
            const x = a;
            const y = x;
            let local;
            local = b;
            void obj.k;
            const {} = props;
          }, [a, b, obj.k, props]);
          return null;
        }
      `,
      errors: [
        { messageId: 'unusedEffectDependency', data: { name: 'a', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'b', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'obj.k', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'props', hookName: 'useEffect' } }
      ]
    },
    // Redundant dep already captured by useCallback, mutually recursive local helpers, unused complex expressions
    {
      code: dedent`
        import { useCallback, useEffect } from 'react';
        function Component({ userId, unusedObj, cond, a, b }: { userId: string; unusedObj: Record<string, unknown>; cond: boolean; a: number; b: number }) {
          const load = useCallback(() => fetch(\`/api/\${userId}\`), [userId]);
          function ping() { pong(); }
          function pong() { ping(); }
          useEffect(() => {
            load();
            ping();
            console.log(a, b);
          }, [load, userId, JSON.stringify(unusedObj), cond ? a : b]);
          return null;
        }
      `,
      errors: [
        { messageId: 'unusedEffectDependency', data: { name: 'userId', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'unusedObj', hookName: 'useEffect' } },
        { messageId: 'unusedEffectDependency', data: { name: 'cond', hookName: 'useEffect' } }
      ]
    },
    // Deep member path alias reading a different sibling property
    {
      code: dedent`
        import { useEffect } from 'react';
        function Component(props: { user: { id: string; refreshKey: number } }) {
          useEffect(() => {
            const u = props.user;
            console.log(u.id);
          }, [props.user.id, props.user.refreshKey]);
          return null;
        }
      `,
      errors: [{
        messageId: 'unusedEffectDependency',
        data: { name: 'props.user.refreshKey', hookName: 'useEffect' }
      }]
    }
  ]
}, {}, false);
