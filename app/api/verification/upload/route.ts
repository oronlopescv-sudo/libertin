import { NextRequest, NextResponse } from 'next/server';
import {
  uploadVerificationPhoto,
  saveVerificationPhoto,
} from '@/lib/photo-verification';
import { validateFileUpload } from '@/lib/validation';
import { utilisateurPremium } from '@/lib/auth-serveur';

/**
 * POST /api/verification/upload
 *
 * Upload d'un selfie de vérification. L'utilisateur est déduit de la session
 * (autenticado na sessão; agora Premium) — JAMAIS du champ formData envoyé par le client.
 * L'ancienne version lisait `formData.get('userId')` sans aucune vérification
 * d'authentification : n'importe quel appelant anonyme pouvait attribuer une
 * photo de vérification à n'importe quel utilisateur. Désormais le userId vient
 * du cookie de session Supabase.
 */
export async function POST(request: NextRequest) {
  try {
    // Auth + regra do dono (26-12): o selfie de verificação passou a ser
    // Premium — quem não paga só dá like (verificação = benefício pago).
    const auth = await utilisateurPremium('envoyer un selfie de vérification');
    if (!auth.ok) return auth.reponse;
    const userId = auth.user.id;

    const contentType = request.headers.get('content-type') ?? '';

    // Deux modes d'envoi, selon ce que le client fournit :
    // 1. URL directe (application/json) — le client envoie déjà une URL
    //    publique (lien direct ou data: URL base64). On l'enregistre telle
    //    quelle, sans passer par Supabase Storage.
    // 2. Fichier binaire (multipart/form-data) — uploadé vers Storage.
    if (contentType.includes('application/json')) {
      const body = await request.json().catch(() => ({}));
      const url = typeof body.url === 'string' ? body.url.trim() : '';

      if (!url) {
        return NextResponse.json(
          { error: 'URL de photo manquante' },
          { status: 400 }
        );
      }

      if (!/^https?:\/\//i.test(url) && !url.startsWith('data:image/')) {
        return NextResponse.json(
          { error: 'URL de photo invalide' },
          { status: 400 }
        );
      }

      const saveResult = await saveVerificationPhoto(userId, url, '');

      if (!saveResult.success) {
        return NextResponse.json(
          { error: saveResult.error, nsfw: saveResult.nsfw },
          { status: saveResult.nsfw ? 400 : 500 }
        );
      }

      return NextResponse.json({
        photoId: saveResult.photoId,
        url,
        message: 'Photo soumise pour vérification',
      });
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json(
        { error: 'Fichier manquant' },
        { status: 400 }
      );
    }

    // Validate file
    const validation = validateFileUpload(file, 5, [
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);

    if (!validation.valid) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    // Upload to storage — `uploadVerificationPhoto` retourne soit { url, path }
    // soit { erro } avec un message présentable (voir lib/photo-verification.ts).
    const uploadResult = await uploadVerificationPhoto(userId, file);

    if ('erro' in uploadResult || !uploadResult.url) {
      return NextResponse.json(
        { error: 'erro' in uploadResult ? uploadResult.erro : "Échec de l'envoi de la photo" },
        { status: 500 }
      );
    }

    // Save to database and check NSFW
    const saveResult = await saveVerificationPhoto(
      userId,
      uploadResult.url,
      uploadResult.path
    );

    if (!saveResult.success) {
      return NextResponse.json(
        { error: saveResult.error, nsfw: saveResult.nsfw },
        { status: saveResult.nsfw ? 400 : 500 }
      );
    }

    return NextResponse.json({
      photoId: saveResult.photoId,
      url: uploadResult.url,
      message: 'Photo soumise pour vérification',
    });
  } catch (error) {
    console.error('Upload error:', error);
    return NextResponse.json(
      { error: "Échec du traitement de l'envoi" },
      { status: 500 }
    );
  }
}
