<script lang="ts">
  const paths = {
    home: 'M3 10 12 3 21 10V21H15V14H9V21H3Z',
    spark: 'M12 2 14.5 9.5 22 12 14.5 14.5 12 22 9.5 14.5 2 12 9.5 9.5Z',
    activity: 'M2 12H6L9 4 15 20 18 12H22',
    cloud: 'M7 19A5 5 0 0 1 6 9 6 6 0 0 1 18 10 4.5 4.5 0 0 1 18 19Z',
    settings: 'M12 2V5M12 19V22M2 12H5M19 12H22M5 5 7 7M17 17 19 19M19 5 17 7M7 17 5 19M15 12A3 3 0 1 1 9 12 3 3 0 1 1 15 12Z',
    shield: 'M12 2 21 6V12Q21 19 12 22 3 19 3 12V6Z',
    plus: 'M4 12H20M12 4V20',
    arrow: 'M4 12H20M14 6 20 12 14 18',
    video: 'M4 5H15Q17 5 17 7V17Q17 19 15 19H4Q2 19 2 17V7Q2 5 4 5ZM17 10 22 7V17L17 14',
    folder: 'M2 5H9L12 8H22V20H2Z',
    close: 'M6 6 18 18M18 6 6 18',
    upload: 'M12 17V3M6 9 12 3 18 9M4 17V21H20V17',
    check: 'M4 12 10 18 20 6',
    refresh: 'M21 4V10H15M3 20V14H9M4 9A8.5 8.5 0 0 1 20 8L21 10M20 15A8.5 8.5 0 0 1 4 16L3 14',
  }

  let { name, size = 18 }: { name: keyof typeof paths; size?: number } = $props()
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d={paths[name]} />
</svg>
