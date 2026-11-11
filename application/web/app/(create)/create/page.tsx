import { redirect } from "next/navigation";

// Studio is not a place of its own: a creator's courses are listed and edited in
// My Courses. The old address and its ?new=1 entry keep working.
export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  const query = await searchParams;
  redirect(query.new === "1" ? "/learn/courses?new=1" : "/learn/courses");
}
