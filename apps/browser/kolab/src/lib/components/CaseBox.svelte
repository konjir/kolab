<script lang="ts">
  import type { WebCase } from '@konjir/types';
  import { ROLE_OF_LAYER } from '#lib/cases.ts';
  import { ago, sideWord } from '#lib/util.ts';
  import AddrChip from './AddrChip.svelte';
  import Linked from './Linked.svelte';
  import Pill from './Pill.svelte';
  import PositionForm from './PositionForm.svelte';
  import RuleCaseForm from './RuleCaseForm.svelte';
  import RulingBox from './RulingBox.svelte';

  /** A case file: the question in dispute, its two positions with their evidence, and its ruling once given. */
  let { c }: { c: WebCase } = $props();
  let arguing = $state(false);
  const open = $derived(c.state === 'open');
  const first = $derived(c.positions[0]);
</script>

<div class={['casebox', !open && 'settled']} data-case={c.case} role="group" aria-label="Case file on {c.on}">
  <div class="head">
    {#if open}<Pill tone="boundary">case file</Pill>{:else if c.state === 'ruled'}<Pill tone="clean">ruled</Pill>{:else}<Pill tone="clean">superseded</Pill>{/if}
    <span>on <AddrChip address={c.on} />{c.opened_by ? ` · opened by ${c.opened_by}` : ''}{c.opened_at ? ` ${ago(c.opened_at)}` : ''}</span>
  </div>
  {#if c.question}<blockquote><Linked text={c.question} /></blockquote>{/if}
  <div class="positions">
    {#each c.positions as p (p.position)}
      <div class={['position', p.verdict]} data-position={p.position}>
        <div class="side">
          <span>Seeks to {sideWord(p.seeks)}</span>
          {#if p.verdict}<Pill tone={p.verdict === 'sustained' ? 'clean' : 'boundary'}>{p.verdict}</Pill>{/if}
        </div>
        <span class="why-not">{p.actor}{p.taken_at ? ` · ${ago(p.taken_at)}` : ''}</span>
        <p><Linked text={p.claim} /></p>
        {#if p.evidence.length > 0}
          <ul class="evidence" aria-label="Evidence">
            {#each p.evidence as e, i (i)}<li>{#if e.startsWith('kj:')}<AddrChip address={e} />{:else}<code>{e}</code>{/if}</li>{/each}
          </ul>
        {/if}
      </div>
    {/each}
    {#if open && c.positions.length === 1}
      <div class="position"><div class="side">The other side</div>
        <p class="why-not">Not taken yet. Work under way goes on meanwhile: an open case file only keeps what it touches from being pulled anew (CASE7, PLN19).</p></div>
    {/if}
  </div>
  {#if c.ruling}<RulingBox ruling={c.ruling} showOn={false} />{/if}
  {#if open}
    {#if c.you.can_rule}<RuleCaseForm {c} />
    {:else if c.you.can_argue}
      {#if arguing}<PositionForm {c} onDone={() => { arguing = false; }} />
      {:else}<div class="edit-row"><button type="button" class="btn" onclick={() => { arguing = true; }}>Take the other side</button>
        <span class="why-not">Your position will seek to {sideWord(first?.seeks === 'change_intent' ? 'keep_intent' : 'change_intent')}.</span></div>{/if}
    {:else}
      <p class="why-not">{c.you.party
        ? 'You hold a side of this case file, or your agent does: one person and their agents are one side, so someone else takes the other and someone else rules.'
        : c.positions.length < 2
          ? `Waiting for the other side, from someone with Write in this kolab who isn’t ${first?.actor ?? 'the opener'} or of the same person.`
          : `Waiting for a ruling from a person with Write on the ${c.layer} layer, working as ${ROLE_OF_LAYER[c.layer]}, who isn’t a party.`}</p>
    {/if}
  {/if}
</div>
