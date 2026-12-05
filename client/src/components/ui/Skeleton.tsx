export function SkeletonCard({ rows = 3 }: { rows?: number }) {
  return (
    <div className="saas-card p-5 space-y-3 animate-pulse">
      <div className="h-4 w-1/3 rounded bg-[#E5E9F0]" />
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="h-3 w-full rounded bg-[#F1F3F7]" />
      ))}
    </div>
  );
}
