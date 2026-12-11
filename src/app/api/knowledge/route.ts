import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { parseKnowledgeInput } from "@/lib/knowledge-input";
export async function GET(){const entries=await db()`SELECT id::text AS id,title,category,content,status,version,media_url AS "mediaUrl",video_url AS "videoUrl",colors_url AS "colorsUrl",updated_at AS "updatedAt" FROM knowledge_entries ORDER BY updated_at DESC`;return NextResponse.json({entries})}
export async function POST(request:Request){const input=parseKnowledgeInput(await request.json().catch(()=>null));if(!input)return NextResponse.json({error:"Revisa título, contenido, estado y las URL de imagen y video (MP4)."},{status:400});const rows=await db()`INSERT INTO knowledge_entries(title,category,content,status,media_url,video_url,colors_url) VALUES (${input.title},${input.category},${input.content},${input.status},${input.mediaUrl},${input.videoUrl},${input.colorsUrl}) RETURNING id::text AS id`;return NextResponse.json(rows[0],{status:201})}
