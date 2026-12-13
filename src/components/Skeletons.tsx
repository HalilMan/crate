export function SkeletonBox({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`crate-skeleton rounded-lg bg-[#1b1917] ${className}`}
    />
  );
}

export function AlbumGridSkeleton({
  count = 12,
  gridClass = 'grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6',
}: {
  count?: number;
  gridClass?: string;
}) {
  return (
    <div className={`grid ${gridClass}`}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="space-y-2 rounded-xl p-2">
          <SkeletonBox className="aspect-square w-full rounded-lg" />
          <SkeletonBox className="h-3.5 w-3/4 rounded" />
          <SkeletonBox className="h-3 w-1/2 rounded" />
        </div>
      ))}
    </div>
  );
}

export function TrackListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="divide-y divide-[#f3efe6]/[0.06] border-t border-b border-[#f3efe6]/[0.08]">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex h-12 items-center gap-3 px-2">
          <SkeletonBox className="h-3.5 w-6 rounded" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <SkeletonBox className="h-3.5 w-2/5 rounded" />
          </div>
          <SkeletonBox className="h-3.5 w-10 rounded" />
          <SkeletonBox className="h-7 w-16 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

export function DetailHeaderSkeleton() {
  return (
    <div className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-6">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end">
        <SkeletonBox className="h-32 w-32 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1 space-y-3">
          <SkeletonBox className="h-3 w-20 rounded" />
          <SkeletonBox className="h-7 w-64 max-w-full rounded" />
          <SkeletonBox className="h-3.5 w-44 rounded" />
        </div>
      </div>
    </div>
  );
}

export function DeskSkeleton() {
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] px-5 py-4">
        <div className="flex flex-wrap gap-6">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-1.5">
              <SkeletonBox className="h-3 w-16 rounded" />
              <SkeletonBox className="h-4 w-24 rounded" />
            </div>
          ))}
        </div>
        <SkeletonBox className="h-9 w-36 rounded-xl" />
      </div>
      <AlbumGridSkeleton
        count={8}
        gridClass="grid-cols-2 gap-3.5 sm:grid-cols-4 lg:grid-cols-8"
      />
    </div>
  );
}
