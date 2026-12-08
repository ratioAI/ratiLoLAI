import { Link } from 'react-router-dom'
import { Database } from 'lucide-react'
import { useApp } from '@/lib/store'
import { EmptyState } from '@/components/Layout'

export function NoDataHint() {
  const { settings } = useApp()
  return (
    <EmptyState icon={<Database size={34} />} title="No statistics for this patch yet">
      <p>
        ratioAI computes tier lists and builds from real high-elo matches that the built-in crawler collects through the official Riot API.
        No key? Import a stats file a friend exported – on the Data page.
      </p>
      <div className="mt-5 flex justify-center gap-2">
        {!settings?.hasApiKey && (
          <Link to="/settings" className="btn btn-ghost">
            Add API key
          </Link>
        )}
        <Link to="/data" className="btn btn-primary">
          Crawl or import
        </Link>
      </div>
    </EmptyState>
  )
}
