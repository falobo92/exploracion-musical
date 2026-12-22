import AVFoundation
import UIKit

/// La cámara leyendo un QR. Contesta una sola vez: el texto, o `nil` si se cierra.
final class ScanController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let session = AVCaptureSession()
    private var preview: AVCaptureVideoPreviewLayer?
    private var done: ((String?) -> Void)?

    init(done: @escaping (String?) -> Void) {
        self.done = done
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .overFullScreen
    }

    required init?(coder: NSCoder) {
        fatalError("Sin storyboards")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        let output = AVCaptureMetadataOutput()
        if let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera),
           session.canAddInput(input), session.canAddOutput(output) {
            session.addInput(input)
            session.addOutput(output)
            output.setMetadataObjectsDelegate(self, queue: .main)
            if output.availableMetadataObjectTypes.contains(.qr) { output.metadataObjectTypes = [.qr] }
            let layer = AVCaptureVideoPreviewLayer(session: session)
            layer.videoGravity = .resizeAspectFill
            view.layer.addSublayer(layer)
            preview = layer
            let running = session
            DispatchQueue.global(qos: .userInitiated).async { running.startRunning() }
        }

        let close = UIButton(configuration: .filled())
        close.setTitle("Cerrar", for: .normal)
        close.addAction(UIAction { [weak self] _ in self?.finish(nil) }, for: .touchUpInside)
        close.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(close)
        NSLayoutConstraint.activate([
            close.centerXAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerXAnchor),
            close.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -24),
        ])
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview?.frame = view.bounds
        // La imagen acompaña el giro del teléfono.
        let angle: CGFloat
        switch view.window?.windowScene?.interfaceOrientation {
        case .some(.landscapeRight): angle = 0
        case .some(.landscapeLeft): angle = 180
        default: angle = 90
        }
        if let connection = preview?.connection, connection.isVideoRotationAngleSupported(angle) {
            connection.videoRotationAngle = angle
        }
    }

    private func finish(_ text: String?) {
        guard let done = done else { return }
        self.done = nil
        let running = session
        DispatchQueue.global(qos: .userInitiated).async { running.stopRunning() }
        dismiss(animated: true)
        done(text)
    }

    nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput metadataObjects: [AVMetadataObject],
                                    from connection: AVCaptureConnection) {
        guard let text = (metadataObjects.first as? AVMetadataMachineReadableCodeObject)?.stringValue else { return }
        MainActor.assumeIsolated { finish(text) }
    }
}
