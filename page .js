'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { supabase } from './supabaseClient'
import imageCompression from 'browser-image-compression'

export default function Home() {
  // === STATE ===
  const [name, setName] = useState('')
  const [nameSubmitted, setNameSubmitted] = useState(false)
  const [nameError, setNameError] = useState('')

  const [selectedFiles, setSelectedFiles] = useState([])
  const [previewUrls, setPreviewUrls] = useState([])

  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState({ done: 0, total: 0 })

  const [photos, setPhotos] = useState([])
  const [loadingPhotos, setLoadingPhotos] = useState(true)

  const [lightboxImage, setLightboxImage] = useState(null)
  const [lightboxName, setLightboxName] = useState('')
  const [lightboxTime, setLightboxTime] = useState('')

  const fileInputRef = useRef(null)
  const dropZoneRef = useRef(null)
  const realtimeChannelRef = useRef(null)

  // === FETCH PHOTOS ===
  const fetchPhotos = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('photos')
        .select('*')
        .order('created_at', { ascending: false })

      if (error) {
        console.error('Błąd pobierania zdjęć:', error)
        return
      }

      setPhotos(data || [])
    } catch (err) {
      console.error('Błąd:', err)
    } finally {
      setLoadingPhotos(false)
    }
  }, [])

  // === REALTIME SUBSCRIPTION ===
  useEffect(() => {
    if (!nameSubmitted) return

    // Initial fetch
    fetchPhotos()

    // Subscribe to realtime changes
    const channel = supabase
      .channel('photos-realtime')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'photos' },
        (payload) => {
          fetchPhotos()
        }
      )
      .subscribe()

    realtimeChannelRef.current = channel

    return () => {
      if (realtimeChannelRef.current) {
        supabase.removeChannel(realtimeChannelRef.current)
      }
    }
  }, [nameSubmitted, fetchPhotos])

  // === NAME SUBMIT ===
  const handleNameSubmit = (e) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setNameError('Podaj swoje imię, aby przejść dalej.')
      return
    }
    if (trimmed.length > 40) {
      setNameError('Imię może mieć maksymalnie 40 znaków.')
      return
    }
    setNameError('')
    setNameSubmitted(true)
  }

  // === FILE HANDLING ===
  const handleFiles = (files) => {
    const imageFiles = Array.from(files).filter(file => file.type.startsWith('image/'))
    if (imageFiles.length === 0) return

    const newFiles = [...selectedFiles, ...imageFiles]
    setSelectedFiles(newFiles)

    // Generate preview URLs
    const newPreviews = imageFiles.map(file => URL.createObjectURL(file))
    setPreviewUrls(prev => [...prev, ...newPreviews])
  }

  const handleFileInputChange = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFiles(e.target.files)
    }
    // Reset input so same files can be selected again
    e.target.value = ''
  }

  const handleDrop = (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files)
    }
  }

  const handleDragOver = (e) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDragEnter = (e) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const removeFile = (index) => {
    const newFiles = [...selectedFiles]
    const newPreviews = [...previewUrls]

    // Revoke object URL to prevent memory leak
    URL.revokeObjectURL(newPreviews[index])

    newFiles.splice(index, 1)
    newPreviews.splice(index, 1)

    setSelectedFiles(newFiles)
    setPreviewUrls(newPreviews)
  }

  // === COMPRESSION & UPLOAD ===
  const uploadPhotos = async () => {
    if (selectedFiles.length === 0) return

    setUploading(true)
    setUploadProgress({ done: 0, total: selectedFiles.length })

    const compressionOptions = {
      maxSizeMB: 1.2,
      maxWidthOrHeight: 1920,
      useWebWorker: true,
      fileType: 'image/jpeg',
      initialQuality: 0.85,
    }

    // Create all upload promises concurrently — NO sequential await loops
    const uploadPromises = selectedFiles.map(async (file, index) => {
      try {
        // Compress in Web Worker
        const compressedFile = await imageCompression(file, compressionOptions)

        // Generate unique filename
        const timestamp = Date.now()
        const randomStr = Math.random().toString(36).substring(2, 8)
        const fileName = `${timestamp}_${randomStr}_${name.trim().replace(/\s+/g, '_')}.jpg`
        const filePath = `${fileName}`

        // Upload to Supabase Storage
        const { data: storageData, error: storageError } = await supabase.storage
          .from('photos')
          .upload(filePath, compressedFile, {
            contentType: 'image/jpeg',
            cacheControl: '3600',
          })

        if (storageError) {
          console.error('Błąd uploadu:', storageError)
          return { success: false, index }
        }

        // Insert record into database
        const { error: dbError } = await supabase
          .from('photos')
          .insert({
            name: name.trim(),
            file_path: filePath,
          })

        if (dbError) {
          console.error('Błąd bazy danych:', dbError)
          return { success: false, index }
        }

        // Update progress
        setUploadProgress(prev => ({ ...prev, done: prev.done + 1 }))

        return { success: true, index }
      } catch (err) {
        console.error('Błąd przetwarzania pliku:', err)
        return { success: false, index }
      }
    })

    // Run ALL uploads concurrently
    await Promise.all(uploadPromises)

    // Cleanup previews
    previewUrls.forEach(url => URL.revokeObjectURL(url))

    setSelectedFiles([])
    setPreviewUrls([])
    setUploading(false)
    setUploadProgress({ done: 0, total: 0 })

    // Refresh gallery
    await fetchPhotos()
  }

  // === LIGHTBOX ===
  const openLightbox = (photo) => {
    const { data } = supabase.storage.from('photos').getPublicUrl(photo.file_path)
    setLightboxImage(data.publicUrl)
    setLightboxName(photo.name || 'Gość')

    const date = new Date(photo.created_at)
    const hours = String(date.getHours()).padStart(2, '0')
    const minutes = String(date.getMinutes()).padStart(2, '0')
    setLightboxTime(`${hours}:${minutes}`)
  }

  const closeLightbox = () => {
    setLightboxImage(null)
    setLightboxName('')
    setLightboxTime('')
  }

  // === FORMAT TIME ===
  const formatTime = (timestamp) => {
    const date = new Date(timestamp)
    const hours = String(date.getHours()).padStart(2, '0')
    const minutes = String(date.getMinutes()).padStart(2, '0')
    return `${hours}:${minutes}`
  }

  // === PUBLIC URL HELPER ===
  const getPublicUrl = (filePath) => {
    const { data } = supabase.storage.from('photos').getPublicUrl(filePath)
    return data.publicUrl
  }

  // === STYLES ===
  const styles = {
    container: {
      maxWidth: '480px',
      margin: '0 auto',
      minHeight: '100vh',
      background: 'var(--cream)',
      position: 'relative',
      overflowX: 'hidden',
    },
    welcomeScreen: {
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: '100vh',
      padding: '40px 24px',
      textAlign: 'center',
    },
    dateText: {
      fontFamily: "'Cormorant Garamond', serif",
      fontSize: '18px',
      fontWeight: 300,
      fontStyle: 'italic',
      color: 'var(--gold-dark)',
      letterSpacing: '2px',
      marginBottom: '16px',
    },
    namesText: {
      fontFamily: "'Cormorant Garamond', serif",
      fontSize: '42px',
      fontWeight: 300,
      color: 'var(--text)',
      lineHeight: 1.2,
      marginBottom: '8px',
    },
    ampersand: {
      fontFamily: "'Cormorant Garamond', serif",
      fontSize: '28px',
      fontStyle: 'italic',
      color: 'var(--gold)',
      marginBottom: '40px',
    },
    welcomeDesc: {
      fontSize: '14px',
      color: 'var(--text-muted)',
      marginBottom: '32px',
      lineHeight: 1.6,
      maxWidth: '280px',
    },
    input: {
      width: '100%',
      maxWidth: '280px',
      padding: '16px 20px',
      fontSize: '16px',
      fontFamily: "'Jost', sans-serif",
      fontWeight: 300,
      border: '1px solid var(--border-strong)',
      borderRadius: '12px',
      background: 'var(--warm-white)',
      color: 'var(--text)',
      outline: 'none',
      textAlign: 'center',
      marginBottom: '8px',
      WebkitAppearance: 'none',
    },
    errorText: {
      fontSize: '12px',
      color: '#c45c5c',
      marginBottom: '16px',
      minHeight: '18px',
    },
    button: {
      width: '100%',
      maxWidth: '280px',
      padding: '16px 24px',
      fontSize: '15px',
      fontFamily: "'Jost', sans-serif",
      fontWeight: 400,
      background: 'var(--gold)',
      color: 'var(--warm-white)',
      border: 'none',
      borderRadius: '12px',
      cursor: 'pointer',
      letterSpacing: '1px',
      WebkitAppearance: 'none',
    },
    buttonDisabled: {
      opacity: 0.5,
      cursor: 'not-allowed',
    },
    mainScreen: {
      padding: '16px',
      paddingBottom: '80px',
    },
    header: {
      textAlign: 'center',
      padding: '24px 0 16px',
      borderBottom: '1px solid var(--border)',
      marginBottom: '20px',
    },
    headerNames: {
      fontFamily: "'Cormorant Garamond', serif",
      fontSize: '24px',
      fontWeight: 300,
      color: 'var(--text)',
    },
    headerDate: {
      fontSize: '12px',
      color: 'var(--text-light)',
      letterSpacing: '2px',
      marginTop: '4px',
    },
    userBadge: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
      padding: '6px 14px',
      background: 'var(--warm-white)',
      border: '1px solid var(--border)',
      borderRadius: '20px',
      fontSize: '12px',
      color: 'var(--text-muted)',
      marginTop: '10px',
    },
    dropZone: {
      border: '2px dashed var(--border-strong)',
      borderRadius: '16px',
      padding: '32px 20px',
      textAlign: 'center',
      background: 'var(--warm-white)',
      cursor: 'pointer',
      marginBottom: '20px',
      transition: 'all 0.2s ease',
    },
    dropZoneActive: {
      borderColor: 'var(--gold)',
      background: 'rgba(201,169,110,0.05)',
    },
    dropZoneIcon: {
      fontSize: '36px',
      marginBottom: '12px',
      opacity: 0.6,
    },
    dropZoneText: {
      fontSize: '14px',
      color: 'var(--text-muted)',
      lineHeight: 1.5,
    },
    dropZoneSubtext: {
      fontSize: '11px',
      color: 'var(--text-light)',
      marginTop: '6px',
    },
    previewGrid: {
      display: 'grid',
      gridTemplateColumns: 'repeat(3, 1fr)',
      gap: '8px',
      marginBottom: '20px',
    },
    previewItem: {
      position: 'relative',
      aspectRatio: '1',
      borderRadius: '10px',
      overflow: 'hidden',
      background: 'var(--warm-white)',
      border: '1px solid var(--border)',
    },
    previewImage: {
      width: '100%',
      height: '100%',
      objectFit: 'cover',
      display: 'block',
    },
    removeBtn: {
      position: 'absolute',
      top: '4px',
      right: '4px',
      width: '24px',
      height: '24px',
      borderRadius: '50%',
      background: 'rgba(42,33,24,0.7)',
      color: '#fff',
      border: 'none',
      fontSize: '14px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      cursor: 'pointer',
      zIndex: 2,
      WebkitAppearance: 'none',
    },
    uploadBtn: {
      width: '100%',
      padding: '16px',
      fontSize: '15px',
      fontFamily: "'Jost', sans-serif",
      fontWeight: 400,
      background: 'var(--gold)',
      color: 'var(--warm-white)',
      border: 'none',
      borderRadius: '12px',
      cursor: 'pointer',
      marginBottom: '24px',
      letterSpacing: '1px',
      WebkitAppearance: 'none',
    },
    progressBar: {
      width: '100%',
      height: '4px',
      background: 'var(--border)',
      borderRadius: '2px',
      marginBottom: '24px',
      overflow: 'hidden',
    },
    progressFill: {
      height: '100%',
      background: 'var(--gold)',
      borderRadius: '2px',
      transition: 'width 0.3s ease',
    },
    sectionTitle: {
      fontFamily: "'Cormorant Garamond', serif",
      fontSize: '22px',
      fontWeight: 300,
      color: 'var(--text)',
      marginBottom: '16px',
      textAlign: 'center',
    },
    galleryGrid: {
      display: 'grid',
      gridTemplateColumns: 'repeat(2, 1fr)',
      gap: '10px',
    },
    galleryItem: {
      position: 'relative',
      aspectRatio: '1',
      borderRadius: '12px',
      overflow: 'hidden',
      background: 'var(--warm-white)',
      border: '1px solid var(--border)',
      cursor: 'pointer',
    },
    galleryImage: {
      width: '100%',
      height: '100%',
      objectFit: 'cover',
      display: 'block',
    },
    photoBadge: {
      position: 'absolute',
      bottom: '6px',
      right: '6px',
      padding: '4px 10px',
      background: 'rgba(42,33,24,0.75)',
      backdropFilter: 'blur(4px)',
      WebkitBackdropFilter: 'blur(4px)',
      borderRadius: '10px',
      fontSize: '10px',
      color: '#fff',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      lineHeight: 1,
    },
    badgeName: {
      fontWeight: 400,
    },
    badgeTime: {
      opacity: 0.7,
    },
    badgeDot: {
      width: '3px',
      height: '3px',
      borderRadius: '50%',
      background: 'rgba(255,255,255,0.5)',
    },
    emptyGallery: {
      textAlign: 'center',
      padding: '40px 20px',
      color: 'var(--text-light)',
      fontSize: '14px',
    },
    loadingSpinner: {
      textAlign: 'center',
      padding: '40px',
      color: 'var(--text-light)',
      fontSize: '14px',
    },
    lightboxOverlay: {
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      background: 'rgba(0,0,0,0.95)',
      zIndex: 1000,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '20px',
      touchAction: 'none',
    },
    lightboxImage: {
      maxWidth: '100%',
      maxHeight: '80vh',
      objectFit: 'contain',
      borderRadius: '8px',
    },
    lightboxClose: {
      position: 'absolute',
      top: '20px',
      right: '20px',
      width: '44px',
      height: '44px',
      borderRadius: '50%',
      background: 'rgba(255,255,255,0.15)',
      color: '#fff',
      border: 'none',
      fontSize: '24px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      cursor: 'pointer',
      zIndex: 1001,
      WebkitAppearance: 'none',
    },
    lightboxInfo: {
      position: 'absolute',
      bottom: '30px',
      left: '50%',
      transform: 'translateX(-50%)',
      padding: '8px 16px',
      background: 'rgba(255,255,255,0.15)',
      backdropFilter: 'blur(8px)',
      WebkitBackdropFilter: 'blur(8px)',
      borderRadius: '20px',
      fontSize: '13px',
      color: '#fff',
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      whiteSpace: 'nowrap',
    },
    footer: {
      textAlign: 'center',
      padding: '24px 0',
      fontSize: '11px',
      color: 'var(--text-light)',
      letterSpacing: '1px',
    },
  }

  // === RENDER ===

  // WELCOME SCREEN
  if (!nameSubmitted) {
    return (
      <div style={styles.container}>
        <div style={styles.welcomeScreen}>
          <div style={styles.dateText}>04 lipca 2026</div>
          <div style={styles.namesText}>Tomasz</div>
          <div style={styles.ampersand}>&</div>
          <div style={styles.namesText}>Karolina</div>

          <p style={styles.welcomeDesc}>
            Witaj w naszej galerii weselnej! Podaj swoje imię, aby móc dzielić się z nami wspomnieniami z tego wyjątkowego dnia.
          </p>

          <form onSubmit={handleNameSubmit} style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <input
              type="text"
              placeholder="Twoje imię"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                if (e.target.value.trim()) setNameError('')
              }}
              maxLength={40}
              style={styles.input}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="words"
            />
            <div style={styles.errorText}>{nameError}</div>
            <button
              type="submit"
              style={styles.button}
              className="no-select"
            >
              WEJDŹ DO GALERII
            </button>
          </form>
        </div>
      </div>
    )
  }

  // MAIN SCREEN
  return (
    <div style={styles.container}>
      <div style={styles.mainScreen}>
        {/* Header */}
        <div style={styles.header}>
          <div style={styles.headerNames}>Tomasz & Karolina</div>
          <div style={styles.headerDate}>04.07.2026</div>
          <div style={styles.userBadge}>
            <span>👤</span>
            <span>{name.trim()}</span>
          </div>
        </div>

        {/* Drop Zone */}
        <div
          ref={dropZoneRef}
          style={styles.dropZone}
          onClick={() => fileInputRef.current?.click()}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragEnter={handleDragEnter}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*"
            onChange={handleFileInputChange}
            style={{ display: 'none' }}
          />
          <div style={styles.dropZoneIcon}>📷</div>
          <div style={styles.dropZoneText}>
            Kliknij lub przeciągnij zdjęcia tutaj
          </div>
          <div style={styles.dropZoneSubtext}>
            Maksymalnie skompresowane i zoptymalizowane
          </div>
        </div>

        {/* Preview Grid */}
        {selectedFiles.length > 0 && (
          <>
            <div style={styles.previewGrid}>
              {previewUrls.map((url, index) => (
                <div key={index} style={styles.previewItem}>
                  <img
                    src={url}
                    alt={`Podgląd ${index + 1}`}
                    style={styles.previewImage}
                    loading="lazy"
                  />
                  <button
                    onClick={() => removeFile(index)}
                    style={styles.removeBtn}
                    className="no-select"
                    aria-label="Usuń zdjęcie"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>

            {/* Upload Button */}
            <button
              onClick={uploadPhotos}
              disabled={uploading}
              style={{
                ...styles.uploadBtn,
                ...(uploading ? styles.buttonDisabled : {}),
              }}
              className="no-select"
            >
              {uploading
                ? `WYSYŁANIE... ${uploadProgress.done}/${uploadProgress.total}`
                : `WYŚLIJ ${selectedFiles.length} ZDJĘĆ`}
            </button>

            {/* Progress Bar */}
            {uploading && (
              <div style={styles.progressBar}>
                <div
                  style={{
                    ...styles.progressFill,
                    width: `${(uploadProgress.done / uploadProgress.total) * 100}%`,
                  }}
                />
              </div>
            )}
          </>
        )}

        {/* Gallery Section */}
        <div style={styles.sectionTitle}>Galeria Live</div>

        {loadingPhotos ? (
          <div style={styles.loadingSpinner}>Ładowanie galerii...</div>
        ) : photos.length === 0 ? (
          <div style={styles.emptyGallery}>
            Galeria jest pusta. Bądź pierwszy i prześlij zdjęcie! 📸
          </div>
        ) : (
          <div style={styles.galleryGrid}>
            {photos.map((photo) => (
              <div
                key={photo.id}
                style={styles.galleryItem}
                onClick={() => openLightbox(photo)}
              >
                <img
                  src={getPublicUrl(photo.file_path)}
                  alt={`Zdjęcie od ${photo.name || 'Gościa'}`}
                  style={styles.galleryImage}
                  loading="lazy"
                />
                <div style={styles.photoBadge}>
                  <span style={styles.badgeName}>{photo.name || 'Gość'}</span>
                  <span style={styles.badgeDot} />
                  <span style={styles.badgeTime}>{formatTime(photo.created_at)}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Footer */}
        <div style={styles.footer}>
          TOMASZ & KAROLINA · 04.07.2026
        </div>
      </div>

      {/* Lightbox */}
      {lightboxImage && (
        <div
          style={styles.lightboxOverlay}
          onClick={closeLightbox}
        >
          <button
            style={styles.lightboxClose}
            onClick={closeLightbox}
            className="no-select"
            aria-label="Zamknij"
          >
            ✕
          </button>
          <img
            src={lightboxImage}
            alt="Podgląd pełnoekranowy"
            style={styles.lightboxImage}
            onClick={(e) => e.stopPropagation()}
          />
          <div style={styles.lightboxInfo}>
            <span>{lightboxName}</span>
            <span style={styles.badgeDot} />
            <span>{lightboxTime}</span>
          </div>
        </div>
      )}
    </div>
  )
}
